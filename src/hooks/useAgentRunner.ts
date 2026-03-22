import { useState, useCallback, useRef } from 'react';
import type { AgentStep, MemoryItem, Tool } from '../types';
import { traces, genericTrace } from '../data/traces';
import { defaultTools } from '../data/tools';

function matchTrace(goal: string) {
  const lower = goal.toLowerCase();
  let best = genericTrace;
  let bestScore = 0;
  for (const trace of traces) {
    const score = trace.keywords.filter(kw => lower.includes(kw)).length;
    if (score > bestScore) {
      bestScore = score;
      best = trace;
    }
  }
  return best;
}

function deepCloneSteps(steps: AgentStep[]): AgentStep[] {
  return steps.map(s => ({
    ...s,
    toolCall: s.toolCall ? { ...s.toolCall } : undefined,
  }));
}

export function useAgentRunner() {
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [tools, setTools] = useState<Tool[]>(defaultTools.map(t => ({ ...t })));
  const [isRunning, setIsRunning] = useState(false);
  const [currentGoal, setCurrentGoal] = useState('');
  const abortRef = useRef(false);

  const reset = useCallback(() => {
    abortRef.current = true;
    setSteps([]);
    setMemories([]);
    setTools(defaultTools.map(t => ({ ...t })));
    setIsRunning(false);
    setCurrentGoal('');
  }, []);

  const run = useCallback((goal: string) => {
    abortRef.current = false;
    const trace = matchTrace(goal);
    const clonedSteps = deepCloneSteps(trace.steps);
    const traceMemories = trace.memories.map(m => ({ ...m }));

    setCurrentGoal(goal);
    setIsRunning(true);
    setSteps([]);
    setMemories([]);
    setTools(defaultTools.map(t => ({ ...t })));

    let memoryIndex = 0;
    const memoryThresholds = [0, 0.3, 0.5, 0.7];

    const processStep = (index: number) => {
      if (abortRef.current || index >= clonedSteps.length) {
        setIsRunning(false);
        return;
      }

      const step = clonedSteps[index];
      step.status = 'running';
      if (step.toolCall) step.toolCall.status = 'running';

      // Activate tool in sidebar
      if (step.toolCall) {
        setTools(prev => prev.map(t =>
          t.name === step.toolCall!.tool ? { ...t, status: 'active' as const } : t
        ));
      }

      setSteps(clonedSteps.slice(0, index + 1).map(s => ({ ...s, toolCall: s.toolCall ? { ...s.toolCall } : undefined })));

      // Add memories at certain progress points
      const progress = index / clonedSteps.length;
      while (memoryIndex < traceMemories.length && memoryIndex < memoryThresholds.length && progress >= memoryThresholds[memoryIndex]) {
        memoryIndex++;
      }
      if (memoryIndex <= traceMemories.length) {
        setMemories(traceMemories.slice(0, Math.max(1, memoryIndex)));
      }

      const delay = step.type === 'thinking' ? 1500 : step.type === 'tool_call' ? 1200 : step.type === 'decompose' ? 1000 : 600;

      setTimeout(() => {
        if (abortRef.current) return;

        step.status = 'complete';
        if (step.toolCall) step.toolCall.status = 'complete';

        // Update tool usage count and set back to idle
        if (step.toolCall) {
          setTools(prev => prev.map(t =>
            t.name === step.toolCall!.tool
              ? { ...t, status: 'idle' as const, usageCount: t.usageCount + 1 }
              : t
          ));
        }

        setSteps(clonedSteps.slice(0, index + 1).map(s => ({ ...s, toolCall: s.toolCall ? { ...s.toolCall } : undefined })));

        setTimeout(() => processStep(index + 1), 200);
      }, delay);
    };

    setTimeout(() => processStep(0), 500);
  }, []);

  return { steps, memories, tools, isRunning, currentGoal, run, reset };
}
