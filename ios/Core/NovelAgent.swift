import Foundation

enum NovelAgent {
    typealias TraceCallback = @Sendable (ToolTraceStep) async -> Void

    struct TurnResult: Sendable, Equatable {
        let reply: String
        let traces: [ToolTraceStep]
        let proposal: Proposal?
    }

    private static let maxSteps = 6

    static func run(
        instruction: String,
        project: NovelProject,
        model: ChatModel,
        onTrace: TraceCallback = { _ in }
    ) async throws -> TurnResult {
        try Task.checkCancellation()
        var conversation = buildInitialMessages(instruction: instruction, project: project)
        var traces = [ToolTraceStep]()
        var latestProposal: Proposal?
        var repairedOnce = false
        var firstDraftScore: Int?

        for _ in 0..<maxSteps {
            try Task.checkCancellation()
            let response = try await model.complete(messages: conversation, tools: AgentTools.all)
            if response.toolCalls.isEmpty {
                let finalText = response.text.isEmpty ? defaultSummary(for: latestProposal) : response.text
                return TurnResult(reply: finalText, traces: traces, proposal: latestProposal)
            }
            conversation.append(LLMMessage(role: .assistant, content: response.text, toolCalls: response.toolCalls))
            for call in response.toolCalls {
                let outcome = await executeOneTool(
                    call: call,
                    project: project,
                    repairedOnce: &repairedOnce,
                    firstDraftScore: &firstDraftScore,
                    latestProposal: &latestProposal,
                    onTrace: onTrace
                )
                traces.append(outcome.trace)
                conversation.append(LLMMessage(
                    role: .tool,
                    content: outcome.toolResult,
                    toolCallId: call.id,
                    toolName: call.name
                ))
            }
        }
        return TurnResult(reply: defaultSummary(for: latestProposal), traces: traces, proposal: latestProposal)
    }

    static func runOfflineAuditAndTidy(project: NovelProject) -> TurnResult {
        let chapter = project.currentChapter
        let beforeReport = QualityEngine.evaluate(text: chapter.text, project: project, chapterIndex: project.currentIndex)
        let tidied = QualityEngine.tidyLocally(chapter.text)
        let afterReport = QualityEngine.evaluate(text: tidied.text, project: project, chapterIndex: project.currentIndex)
        let traces = [
            ToolTraceStep(tool: "run_qc", label: "离线 5 维质检", detail: "初评 \(beforeReport.totalScore)/100", status: .done),
            ToolTraceStep(tool: "tidy_local", label: "离线排版纠错", detail: tidied.notes.joined(separator: "；"), status: .done)
        ]
        if tidied.text == chapter.text {
            let note = beforeReport.suggestions.isEmpty
                ? "当前章节排版规范，离线质检 \(beforeReport.totalScore)/100。"
                : "排版无需调整（离线质检 \(beforeReport.totalScore)/100）。改进建议：\n• " + beforeReport.suggestions.joined(separator: "\n• ")
            return TurnResult(reply: note, traces: traces, proposal: nil)
        }
        let proposal = Proposal(
            kind: .chapterText,
            title: "离线排版与引号修复",
            summary: tidied.notes.joined(separator: "；"),
            chapterIndex: project.currentIndex,
            beforeText: chapter.text,
            afterText: tidied.text,
            beforeQC: beforeReport.totalScore,
            afterQC: afterReport.totalScore,
            qcReport: afterReport
        )
        return TurnResult(
            reply: "已完成本地质检（\(beforeReport.totalScore) → \(afterReport.totalScore) 分）并生成修复提案，点击下方卡片可对比采纳。",
            traces: traces,
            proposal: proposal
        )
    }

    private static func executeOneTool(
        call: ToolCall,
        project: NovelProject,
        repairedOnce: inout Bool,
        firstDraftScore: inout Int?,
        latestProposal: inout Proposal?,
        onTrace: TraceCallback
    ) async -> (trace: ToolTraceStep, toolResult: String) {
        let start = Date()
        let out = AgentTools.execute(call: call, project: project)
        let elapsed = max(1, Int(Date().timeIntervalSince(start) * 1000))
        var toolResult = out.content
        var detail = out.traceDetail

        if var prop = out.proposal {
            if prop.kind == .chapterText, let score = prop.afterQC {
                if score < QualityEngine.passThreshold, !repairedOnce {
                    repairedOnce = true
                    firstDraftScore = score
                    let issues = prop.qcReport?.suggestions.joined(separator: "；") ?? "增强冲突与钩子"
                    toolResult = "草稿初评仅 \(score) 分（低于 \(QualityEngine.passThreshold) 分及格线）。问题：\(issues)。请针对性重写 1 轮后再次调用 propose_chapter 提交修复版。"
                    detail = "初稿 \(score) 分 < \(QualityEngine.passThreshold)，触发自动自愈"
                } else {
                    prop.beforeQC = firstDraftScore
                    latestProposal = prop
                }
            } else {
                latestProposal = prop
            }
        }
        let step = ToolTraceStep(tool: call.name, label: out.traceLabel, detail: detail, status: .done, durationMs: elapsed)
        await onTrace(step)
        return (step, toolResult)
    }

    private static func buildInitialMessages(instruction: String, project: NovelProject) -> [LLMMessage] {
        let system = """
        你是 Novel Copilot 的专业中文小说创作 Agent。
        你拥有本地工具，可按需调用 read_story_vault、read_chapter、search_codex、run_qc，并通过 propose_chapter / propose_plot_branches / propose_codex_updates 输出可供作者一键采纳的结构化提案。
        工作准则：
        1. 动笔写正文或推演剧情前，先调用 read_story_vault 和 read_chapter 了解设定与前文，避免吃书。
        2. 写正文时拒绝 AI 套话（如“不禁”“微微一笑”“空气仿佛凝固”），用动作、对话和具体细节推进，章末留钩子。
        3. 凡涉及改稿/续写必须调用 propose_chapter 提交完整章节正文；凡涉及剧情分叉必须调用 propose_plot_branches；凡涉及新增人物、伏笔或大纲必须调用 propose_codex_updates。
        4. 提交提案后用 2-4 句简明中文总结你的思路。
        当前作品：《\(project.title)》（共 \(project.chapters.count) 章），作者当前位于第 \(project.currentIndex + 1) 章《\(project.currentChapter.title)》（\(project.currentChapter.text.count) 字）。
        """
        var history = [LLMMessage(role: .system, content: system)]
        for msg in project.messages.suffix(6) {
            let role: LLMMessage.Role = msg.role == .user ? .user : .assistant
            history.append(LLMMessage(role: role, content: msg.content))
        }
        history.append(LLMMessage(role: .user, content: instruction))
        return history
    }

    private static func defaultSummary(for proposal: Proposal?) -> String {
        guard let proposal else { return "已完成分析。" }
        return "已生成「\(proposal.title)」，可在下方卡片查看并一键采纳。"
    }
}
