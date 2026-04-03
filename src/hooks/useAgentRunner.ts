/**
 * ============================================================================
 * useAgentRunner - Agent 執行引擎核心 Hook
 * ============================================================================
 *
 * 【系統定位】
 * 這是 7/24 Office 系統的「心臟」，負責協調 UI 層與數據層的交互。
 * 採用「模擬執行」模式，透過預定義的軌跡 (Traces) 模擬 AI Agent 的行為，
 * 而非真實調用 LLM API。這種設計允許前端獨立開發與演示。
 *
 * 【唯一職責】
 * 1. 管理執行狀態機 (idle → running → complete/aborted)
 * 2. 協調三層記憶架構的更新節奏
 * 3. 驅動工具面板的視覺反饋
 *
 * 【數據一致性策略】
 * - 使用 React State 作為單一數據源 (Single Source of Truth)
 * - 所有狀態更新均透過 setter 函數，確保不可變性 (Immutability)
 * - 使用深拷貝 (deepCloneSteps) 隔離原始數據，防止意外污染
 *
 * 【架構決策：為何不用 Redux/Zustand？】
 * 此 Hook 管理的狀態生命週期僅限於單一會話，無需跨組件共享，
 * 使用 useState 保持輕量，避免引入過度抽象。
 */

import { useState, useCallback, useRef } from 'react';
import type { AgentStep, MemoryItem, Tool } from '../types';
import { traces, genericTrace } from '../data/traces';
import { defaultTools } from '../data/tools';

// ============================================================================
// 私有工具函數 - 僅供此模組內部使用
// ============================================================================

/**
 * matchTrace - 根據用戶目標匹配最相關的執行軌跡
 *
 * 【Why - 為何需要模糊匹配？】
 * 用戶輸入是不可控的，我們無法預先定義所有可能的目標表述。
 * 透過關鍵詞匹配，可以在有限軌跡集中找到最接近的「腳本」，
 * 實現「看起來智能」的響應效果。
 *
 * 【算法複雜度】
 * 時間: O(n * m) - n 為軌跡數量，m 為關鍵詞數量
 * 空間: O(1) - 常數級臨時變量
 *
 * @param goal - 用戶輸入的目標描述
 * @returns 匹配度最高的軌跡，若無匹配則返回通用軌跡
 */
function matchTrace(goal: string) {
  const lower = goal.toLowerCase();
  let best = genericTrace;  // @guard: 默認使用通用軌跡，確保永遠有返回值
  let bestScore = 0;

  for (const trace of traces) {
    // 計算關鍵詞命中率：有多少關鍵詞出現在目標中
    const score = trace.keywords.filter(kw => lower.includes(kw)).length;
    if (score > bestScore) {
      bestScore = score;
      best = trace;
    }
  }
  return best;
}

/**
 * deepCloneSteps - 深拷貝步驟數組
 *
 * 【Why - 為何需要深拷貝？】
 * React 的狀態必須保持不可變性。如果我們直接修改原始 traces 中的對象，
 * 會導致以下問題：
 * 1. 重複執行時，上次的狀態殘留會污染新執行
 * 2. React 無法正確檢測變化，導致 UI 不更新
 *
 * 【為何不用 structuredClone？】
 * structuredClone 無法處理 undefined 值（會被轉為 null），
 * 而 toolCall 欄位明確使用 undefined 表示「無工具調用」。
 *
 * @param steps - 原始步驟數組
 * @returns 完全獨立的副本
 */
function deepCloneSteps(steps: AgentStep[]): AgentStep[] {
  return steps.map(s => ({
    ...s,
    // @edge: toolCall 可能為 undefined，需保留此語義
    toolCall: s.toolCall ? { ...s.toolCall } : undefined,
  }));
}

// ============================================================================
// 主 Hook 實現
// ============================================================================

export function useAgentRunner() {
  // ---------------------------------------------------------------------------
  // 狀態定義 - 所有狀態均為「會話級別」，組件卸載時自動銷毀
  // ---------------------------------------------------------------------------

  /** 執行步驟序列 - 當前會話的所有步驟，按時間順序排列 */
  const [steps, setSteps] = useState<AgentStep[]>([]);

  /** 記憶項目 - 三層記憶架構的當前可見內容 */
  const [memories, setMemories] = useState<MemoryItem[]>([]);

  /** 工具列表 - 註冊的所有工具及其狀態/使用次數 */
  const [tools, setTools] = useState<Tool[]>(defaultTools.map(t => ({ ...t })));

  /** 執行中標誌 - 控制 UI 的 loading 狀態 */
  const [isRunning, setIsRunning] = useState(false);

  /** 當前目標 - 用戶輸入的原始目標，用於顯示和日誌 */
  const [currentGoal, setCurrentGoal] = useState('');

  /**
   * 中斷標誌 - 使用 useRef 而非 useState
   *
   * 【Why - 為何用 useRef？】
   * 這是一個「逃逸艙」模式：
   * - 我們需要在不觸發重新渲染的情況下，讓 setTimeout 回調能夠讀取最新值
   * - 如果用 useState，回調中的值會是 stale closure（閉包陷阱）
   * - useRef 的值變化不會觸發渲染，但永遠是最新值
   */
  const abortRef = useRef(false);

  // ---------------------------------------------------------------------------
  // reset - 重置所有狀態到初始值
  // ---------------------------------------------------------------------------

  /**
   * reset - 重置執行器狀態
   *
   * 【Summary】
   * 清空當前會話的所有數據，為新執行做準備。
   *
   * 【Logic】
   * Step 1: 設置中斷標誌，停止任何進行中的 setTimeout 鏈
   * Step 2: 清空所有狀態數組
   * Step 3: 重置工具狀態和使用計數
   *
   * 【Implicit Rules】
   * - 中斷標誌必須先於狀態清空設置，否則可能有「半完成」的中間狀態
   * - 工具列表需重新從 defaultTools 複製，而非直接修改原數組
   */
  const reset = useCallback(() => {
    abortRef.current = true;  // @guard: 先設置中斷，防止後續回調繼續執行
    setSteps([]);
    setMemories([]);
    setTools(defaultTools.map(t => ({ ...t })));
    setIsRunning(false);
    setCurrentGoal('');
  }, []);

  // ---------------------------------------------------------------------------
  // run - 執行 Agent 的核心邏輯
  // ---------------------------------------------------------------------------

  /**
   * run - 啟動 Agent 執行流程
   *
   * 【Summary】
   * 根據用戶目標，模擬 AI Agent 的思考-行動循環 (Think-Act Loop)。
   *
   * 【Logic - 主流程】
   * Step 1: 重置中斷標誌，允許新執行
   * Step 2: 匹配最相關的執行軌跡
   * Step 3: 深拷貝軌跡數據，確保隔離性
   * Step 4: 初始化狀態，觸發 UI 更新
   * Step 5: 啟動遞歸執行鏈 (processStep)
   *
   * 【Implicit Rules - 魔法數字解釋】
   * - memoryThresholds: [0, 0.3, 0.5, 0.7] 表示在進度 0%, 30%, 50%, 70% 時
   *   分別「解鎖」新的記憶層，模擬 AI 的「逐步回憶」過程
   * - 這種設計讓用戶感覺 AI 是在「思考」，而非一次性返回結果
   *
   * @param goal - 用戶輸入的目標描述
   */
  const run = useCallback((goal: string) => {
    // Step 1: 允許執行
    abortRef.current = false;

    // Step 2: 智能匹配軌跡
    const trace = matchTrace(goal);

    // Step 3: 隔離數據 - 防止修改污染原始軌跡
    const clonedSteps = deepCloneSteps(trace.steps);
    const traceMemories = trace.memories.map(m => ({ ...m }));

    // Step 4: 初始化 UI 狀態
    setCurrentGoal(goal);
    setIsRunning(true);
    setSteps([]);       // 清空舊步驟，準備顯示新執行
    setMemories([]);    // 清空舊記憶
    setTools(defaultTools.map(t => ({ ...t })));  // 重置工具狀態

    // Step 5: 初始化記憶控制變量
    let memoryIndex = 0;
    // @magic: 記憶解鎖閾值 - 在特定進度點觸發記憶更新
    // 設計意圖：讓用戶看到「AI 正在逐步檢索相關記憶」
    const memoryThresholds = [0, 0.3, 0.5, 0.7];

    // -------------------------------------------------------------------------
    // processStep - 遞歸執行單個步驟
    // -------------------------------------------------------------------------

    /**
     * processStep - 處理單個執行步驟
     *
     * 【Why - 為何用遞歸而非循環？】
     * 每個步驟需要等待異步延遲後才能執行下一步。
     * 使用 setTimeout 遞歸調用，可以精確控制步驟間的時間間隔，
     * 讓用戶觀察到「逐步思考」的過程。
     *
     * 【算法複雜度】
     * 時間: O(n) - n 為步驟數量，每步執行一次
     * 空間: O(n) - 遞歸調用棧深度
     *
     * @param index - 當前步驟索引
     */
    const processStep = (index: number) => {
      // @guard: 中斷檢查 - 用戶可能已點擊 reset
      // @guard: 越界檢查 - 所有步驟已執行完畢
      if (abortRef.current || index >= clonedSteps.length) {
        setIsRunning(false);
        return;
      }

      // Step A: 標記當前步驟為「執行中」
      const step = clonedSteps[index];
      step.status = 'running';
      if (step.toolCall) step.toolCall.status = 'running';

      // Step B: 觸發工具面板的高亮效果
      // Why: 讓用戶知道 Agent 正在使用哪個工具
      if (step.toolCall) {
        setTools(prev => prev.map(t =>
          t.name === step.toolCall!.tool ? { ...t, status: 'active' as const } : t
        ));
      }

      // Step C: 更新步驟列表 - 觸發 UI 重新渲染
      // @edge: 必須創建新數組，否則 React 檢測不到變化
      setSteps(clonedSteps.slice(0, index + 1).map(s => ({ ...s, toolCall: s.toolCall ? { ...s.toolCall } : undefined })));

      // Step D: 記憶層更新邏輯
      // Why: 記憶的更新應該與進度掛鉤，而非隨機出現
      const progress = index / clonedSteps.length;

      // @logic: 根據進度閾值，計算應顯示多少記憶項
      while (memoryIndex < traceMemories.length &&
             memoryIndex < memoryThresholds.length &&
             progress >= memoryThresholds[memoryIndex]) {
        memoryIndex++;
      }

      // @guard: 確保 memoryIndex 不越界
      if (memoryIndex <= traceMemories.length) {
        setMemories(traceMemories.slice(0, Math.max(1, memoryIndex)));
      }

      // Step E: 計算延遲時間
      // @magic: 不同類型步驟的延遲 - 模擬真實 AI 思考時間
      // thinking > tool_call > decompose > result
      // 設計意圖：思考需要最長時間，結果輸出最快
      const delay = step.type === 'thinking' ? 1500
                  : step.type === 'tool_call' ? 1200
                  : step.type === 'decompose' ? 1000
                  : 600;

      // Step F: 模擬異步執行
      setTimeout(() => {
        // @guard: 再次檢查中斷標誌 - setTimeout 回調執行時狀態可能已變
        if (abortRef.current) return;

        // 標記步驟完成
        step.status = 'complete';
        if (step.toolCall) step.toolCall.status = 'complete';

        // 更新工具使用計數，並重置為 idle 狀態
        if (step.toolCall) {
          setTools(prev => prev.map(t =>
            t.name === step.toolCall!.tool
              ? { ...t, status: 'idle' as const, usageCount: t.usageCount + 1 }
              : t
          ));
        }

        // 更新步驟列表，顯示完成狀態
        setSteps(clonedSteps.slice(0, index + 1).map(s => ({ ...s, toolCall: s.toolCall ? { ...s.toolCall } : undefined })));

        // @magic: 步驟間隔 200ms - 給用戶短暫的「呼吸時間」
        setTimeout(() => processStep(index + 1), 200);
      }, delay);
    };

    // Step 6: 啟動執行鏈
    // @magic: 初始延遲 500ms - 讓用戶看到「開始執行」的初始狀態
    setTimeout(() => processStep(0), 500);
  }, []);

  // ---------------------------------------------------------------------------
  // 返回公開 API
  // ---------------------------------------------------------------------------

  /**
   * Hook 返回值 - 僅暴露必要的狀態和方法
   *
   * 設計決策：不暴露 setSteps 等內部 setter，強制調用者透過 run/reset 操作
   */
  return {
    steps,        // 當前步驟列表（只讀）
    memories,     // 當前記憶列表（只讀）
    tools,        // 工具列表（只讀）
    isRunning,    // 執行狀態（只讀）
    currentGoal,  // 當前目標（只讀）
    run,          // 啟動執行
    reset         // 重置狀態
  };
}
