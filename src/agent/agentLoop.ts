import type { AgentRuntimeAdapter, AgentMessage, AgentMessageContent, AdapterUsage } from './adapters/types.js';
import type { AgentRunObserver } from '../services/agentObservability.js';
import { AgentTools } from './tools.js';

export interface ToolExecutor {
  (name: string, args: any): Promise<any>;
}

export interface AgentLoopOptions {
  adapter: AgentRuntimeAdapter;
  systemPrompt: string;
  executor: ToolExecutor;
  maxIterations?: number;
  /** 首轮用户任务消息；缺省时使用通用章节写作指令 */
  initialUserMessage?: string;
  /** 可选续写消息前缀（用于自愈轮复用既有对话并命中 Prompt Cache） */
  initialMessages?: AgentMessage[];
  /** LLM Span 名称前缀（默认 'turn'） */
  spanNamePrefix?: string;
  /** 可选观测器：自动记录每轮 LLM 调用与工具调用 Span */
  observer?: AgentRunObserver;
}

export interface AgentRunResult {
  proposal?: any;
  messages: AgentMessage[];
  usage: AdapterUsage;
  turns: number;
  toolCallsCount: number;
  status: 'completed' | 'max_iterations_reached' | 'error';
  error?: string;
}

export async function runAgentLoop(options: AgentLoopOptions): Promise<AgentRunResult> {
  const {
    adapter,
    systemPrompt,
    executor,
    maxIterations = 15,
    initialUserMessage = '请根据当前任务上下文创作本章。先按需读取资料，完成后调用 submit_proposal 提交提案。',
    initialMessages,
    spanNamePrefix = 'turn',
    observer,
  } = options;

  const messages: AgentMessage[] = [
    ...(initialMessages ? [...initialMessages] : []),
    {
      role: 'user',
      content: initialUserMessage,
    },
  ];
  let iterations = 0;
  let emptyToolTurns = 0;
  let toolCallsCount = 0;

  const totalUsage: AdapterUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheHitTokens: 0,
    cacheCreationTokens: 0,
  };

  while (iterations < maxIterations) {
    iterations++;
    const turnStartedAt = Date.now();

    try {
      const response = await adapter.chat(systemPrompt, messages, AgentTools);
      const turnDurationMs = Date.now() - turnStartedAt;

      totalUsage.inputTokens += response.usage.inputTokens;
      totalUsage.outputTokens += response.usage.outputTokens;
      if (response.usage.cacheHitTokens) {
        totalUsage.cacheHitTokens = (totalUsage.cacheHitTokens || 0) + response.usage.cacheHitTokens;
      }
      if (response.usage.cacheCreationTokens) {
        totalUsage.cacheCreationTokens = (totalUsage.cacheCreationTokens || 0) + response.usage.cacheCreationTokens;
      }

      observer?.recordSpan({
        spanType: 'llm_turn',
        name: `${spanNamePrefix}_${iterations}`,
        status: 'ok',
        inputTokens: response.usage.inputTokens,
        outputTokens: response.usage.outputTokens,
        cacheReadTokens: response.usage.cacheHitTokens || 0,
        cacheCreationTokens: response.usage.cacheCreationTokens || 0,
        durationMs: turnDurationMs,
        outputPreview: response.toolCalls?.length
          ? `tool_calls: ${response.toolCalls.map((t) => t.name).join(', ')}`
          : response.message.content,
      });

      messages.push(response.message);

      if (!response.toolCalls || response.toolCalls.length === 0) {
        emptyToolTurns += 1;
        if (emptyToolTurns >= 3) {
          return {
            status: 'error',
            error: 'Agent 连续多轮未调用工具，已中止以避免空转。',
            messages,
            usage: totalUsage,
            turns: iterations,
            toolCallsCount,
          };
        }
        messages.push({
          role: 'user',
          content: '请调用工具获取上下文，或调用 submit_proposal 提交你的提案。不要只回复文字。',
        });
        continue;
      }

      emptyToolTurns = 0;
      const toolResults: AgentMessageContent[] = [];
      let proposalData: any = null;

      for (const tc of response.toolCalls) {
        toolCallsCount += 1;
        const toolStartedAt = Date.now();

        if (tc.name === 'submit_proposal') {
          proposalData = tc.arguments;
          observer?.recordSpan({
            spanType: 'tool_call',
            name: tc.name,
            status: 'ok',
            durationMs: Date.now() - toolStartedAt,
            inputPreview: {
              sceneCount: Array.isArray(tc.arguments?.scene_plan) ? tc.arguments.scene_plan.length : 0,
              chapterChars: typeof tc.arguments?.chapter_text === 'string' ? tc.arguments.chapter_text.length : 0,
            },
            outputPreview: 'Proposal submitted',
          });
          toolResults.push({
            type: 'tool_result',
            tool_use_id: tc.id,
            content: JSON.stringify({ success: true, message: 'Proposal submitted successfully.' }),
          });
          continue;
        }

        try {
          const result = await executor(tc.name, tc.arguments);
          const serialized = typeof result === 'string' ? result : JSON.stringify(result);
          observer?.recordSpan({
            spanType: 'tool_call',
            name: tc.name,
            status: 'ok',
            durationMs: Date.now() - toolStartedAt,
            inputPreview: tc.arguments,
            outputPreview: serialized,
          });
          toolResults.push({
            type: 'tool_result',
            tool_use_id: tc.id,
            content: serialized,
          });
        } catch (err: any) {
          const errMsg = err.message || String(err);
          observer?.recordSpan({
            spanType: 'tool_call',
            name: tc.name,
            status: 'error',
            durationMs: Date.now() - toolStartedAt,
            inputPreview: tc.arguments,
            errorMessage: errMsg,
          });
          toolResults.push({
            type: 'tool_result',
            tool_use_id: tc.id,
            is_error: true,
            content: errMsg,
          });
        }
      }

      // Anthropic 需要 user 消息承载 tool_result；OpenAI adapter 识别 role=tool
      messages.push({
        role: 'tool',
        content: toolResults,
      });

      if (proposalData) {
        return {
          status: 'completed',
          proposal: proposalData,
          messages,
          usage: totalUsage,
          turns: iterations,
          toolCallsCount,
        };
      }
    } catch (error: any) {
      const errMsg = error.message || String(error);
      observer?.recordSpan({
        spanType: 'llm_turn',
        name: `${spanNamePrefix}_${iterations}`,
        status: 'error',
        durationMs: Date.now() - turnStartedAt,
        errorMessage: errMsg,
      });
      return {
        status: 'error',
        error: errMsg,
        messages,
        usage: totalUsage,
        turns: iterations,
        toolCallsCount,
      };
    }
  }

  return {
    status: 'max_iterations_reached',
    messages,
    usage: totalUsage,
    turns: iterations,
    toolCallsCount,
  };
}
