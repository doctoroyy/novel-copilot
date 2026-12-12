import Foundation

enum AgentTools {
    static let all: [ToolSpec] = [
        ToolSpec(
            name: "read_story_vault",
            description: "读取本作的故事圣经、文风要求、全部人物档案和未回收伏笔。写作或推演前应优先调用。",
            parametersJSON: #"{"type":"object","properties":{}}"#
        ),
        ToolSpec(
            name: "read_chapter",
            description: "读取指定序号章节的标题、章纲与正文内容（序号从 1 开始）。",
            parametersJSON: #"{"type":"object","properties":{"chapter_number":{"type":"integer","description":"章节序号，从1开始"}},"required":["chapter_number"]}"#
        ),
        ToolSpec(
            name: "search_codex",
            description: "按关键词在人物档案、伏笔与各章正文中检索相关设定与上下文。",
            parametersJSON: #"{"type":"object","properties":{"query":{"type":"string","description":"关键词"}},"required":["query"]}"#
        ),
        ToolSpec(
            name: "run_qc",
            description: "对草稿正文运行 5 维网文质检评分（标点排版、文风去AI腔、章末钩子、节奏密度、设定承接），返回总分和修改建议。",
            parametersJSON: #"{"type":"object","properties":{"text":{"type":"string","description":"待检查的完整章节正文"}},"required":["text"]}"#
        ),
        ToolSpec(
            name: "propose_chapter",
            description: "提交可供作者审阅和一键采纳的章节正文修改稿（续写、重写或润色）。必须提交完整替换后的章节正文。",
            parametersJSON: #"{"type":"object","properties":{"title":{"type":"string","description":"提案标题，如“续写渡口悬念段”"},"summary":{"type":"string","description":"说明改动思路与节拍"},"chapter_number":{"type":"integer","description":"目标章节序号，从1开始"},"chapter_text":{"type":"string","description":"修改或续写后的完整章节正文"}},"required":["title","summary","chapter_text"]}"#
        ),
        ToolSpec(
            name: "propose_plot_branches",
            description: "提交 2 到 3 个带张力与后果评估的剧情分支选项卡片，供作者直接点击拍板。",
            parametersJSON: #"{"type":"object","properties":{"title":{"type":"string","description":"分叉主题"},"summary":{"type":"string","description":"当前局势简述"},"options":{"type":"array","items":{"type":"object","properties":{"title":{"type":"string"},"tension":{"type":"string"},"consequence":{"type":"string"},"prompt":{"type":"string"}},"required":["title","tension","consequence","prompt"]}}},"required":["title","summary","options"]}"#
        ),
        ToolSpec(
            name: "propose_codex_updates",
            description: "提交新增或更新的人物卡、伏笔线索或章节大纲规划，供作者一键写入设定集与目录。",
            parametersJSON: #"{"type":"object","properties":{"title":{"type":"string"},"summary":{"type":"string"},"characters":{"type":"array","items":{"type":"object","properties":{"name":{"type":"string"},"role":{"type":"string"},"traits":{"type":"string"},"status":{"type":"string"}},"required":["name","role","traits","status"]}},"threads":{"type":"array","items":{"type":"object","properties":{"title":{"type":"string"},"detail":{"type":"string"}},"required":["title","detail"]}},"chapters":{"type":"array","items":{"type":"object","properties":{"title":{"type":"string"},"outline":{"type":"string"}},"required":["title","outline"]}}},"required":["title","summary"]}"#
        )
    ]

    struct ExecutionOutput: Sendable {
        let content: String
        let traceLabel: String
        let traceDetail: String
        let proposal: Proposal?
        let qcScore: Int?
    }

    static func execute(call: ToolCall, project: NovelProject) -> ExecutionOutput {
        let args = parseArgs(call.argumentsJSON)
        switch call.name {
        case "read_story_vault": return runReadVault(project)
        case "read_chapter": return runReadChapter(args, project: project)
        case "search_codex": return runSearchCodex(args, project: project)
        case "run_qc": return runQC(args, project: project)
        case "propose_chapter": return runProposeChapter(args, project: project)
        case "propose_plot_branches": return runProposeBranches(args)
        case "propose_codex_updates": return runProposeCodex(args)
        default:
            return ExecutionOutput(
                content: "未知工具：\(call.name)",
                traceLabel: "未知工具",
                traceDetail: call.name,
                proposal: nil,
                qcScore: nil
            )
        }
    }

    private static func parseArgs(_ json: String) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]) ?? [:]
    }

    private static func runReadVault(_ project: NovelProject) -> ExecutionOutput {
        let chars = project.characters.map { "• \($0.name)（\($0.role)）：\($0.traits)｜当前：\($0.status)" }
        let openThreads = project.threads.filter { !$0.resolved }.map { "• \($0.title)：\($0.detail)" }
        let body = """
        作品：《\(project.title)》（\(project.genre)）
        故事圣经：\(project.bible.isEmpty ? "暂无" : project.bible)
        文风基调：\(project.styleGuide.isEmpty ? "暂无" : project.styleGuide)
        人物档案（\(chars.count)）：
        \(chars.isEmpty ? "暂无" : chars.joined(separator: "\n"))
        未回收伏笔（\(openThreads.count)）：
        \(openThreads.isEmpty ? "暂无" : openThreads.joined(separator: "\n"))
        """
        return ExecutionOutput(
            content: body,
            traceLabel: "查阅设定集",
            traceDetail: "读取 \(project.characters.count) 位人物与 \(openThreads.count) 条伏笔",
            proposal: nil,
            qcScore: nil
        )
    }

    private static func runReadChapter(_ args: [String: Any], project: NovelProject) -> ExecutionOutput {
        let number = (args["chapter_number"] as? Int) ?? (project.currentIndex + 1)
        let idx = number - 1
        guard project.chapters.indices.contains(idx) else {
            return ExecutionOutput(
                content: "第 \(number) 章不存在，当前共有 \(project.chapters.count) 章。",
                traceLabel: "读取第 \(number) 章",
                traceDetail: "章节不存在",
                proposal: nil,
                qcScore: nil
            )
        }
        let ch = project.chapters[idx]
        let text = """
        章节：第 \(number) 章 \(ch.title)（\(ch.text.count) 字）
        章纲：\(ch.outline.isEmpty ? "暂无" : ch.outline)
        正文：
        \(ch.text.isEmpty ? "（尚无正文）" : ch.text)
        """
        return ExecutionOutput(
            content: text,
            traceLabel: "回读第 \(number) 章",
            traceDetail: "\(ch.title) · \(ch.text.count) 字",
            proposal: nil,
            qcScore: nil
        )
    }

    private static func runSearchCodex(_ args: [String: Any], project: NovelProject) -> ExecutionOutput {
        let query = stringArg(args, "query")
        guard !query.isEmpty else {
            return ExecutionOutput(content: "关键词为空。", traceLabel: "检索设定", traceDetail: "空关键词", proposal: nil, qcScore: nil)
        }
        let hits = searchCharacters(query, in: project.characters)
            + searchThreads(query, in: project.threads)
            + searchChapters(query, in: project.chapters)
        let summary = hits.isEmpty ? "未检索到与「\(query)」相关的设定或原文。" : hits.joined(separator: "\n")
        return ExecutionOutput(content: summary, traceLabel: "检索「\(query)」", traceDetail: "命中 \(hits.count) 条上下文", proposal: nil, qcScore: nil)
    }

    private static func searchCharacters(_ query: String, in characters: [CharacterCard]) -> [String] {
        characters.compactMap { c in
            let blob = "\(c.name) \(c.traits) \(c.status)"
            return blob.contains(query) ? "人物 \(c.name)：\(c.traits)｜\(c.status)" : nil
        }
    }

    private static func searchThreads(_ query: String, in threads: [PlotThread]) -> [String] {
        threads.compactMap { t in
            "\(t.title) \(t.detail)".contains(query) ? "伏笔 \(t.title)：\(t.detail)" : nil
        }
    }

    private static func searchChapters(_ query: String, in chapters: [Chapter]) -> [String] {
        chapters.enumerated().compactMap { i, ch in
            "\(ch.text) \(ch.outline)".contains(query) ? "第 \(i + 1) 章《\(ch.title)》命中关键词" : nil
        }
    }

    private static func stringArg(_ args: [String: Any], _ key: String, fallback: String = "") -> String {
        let raw = (args[key] as? String ?? "").clean
        return raw.isEmpty ? fallback : raw
    }

    private static func runQC(_ args: [String: Any], project: NovelProject) -> ExecutionOutput {
        let text = stringArg(args, "text", fallback: project.currentChapter.text)
        let report = QualityEngine.evaluate(text: text, project: project, chapterIndex: project.currentIndex)
        let breakdown = report.dimensions.map { "\($0.name)：\($0.score) 分（\($0.note)）" }.joined(separator: "\n")
        return ExecutionOutput(
            content: "质检总分：\(report.totalScore)/100\n\(breakdown)",
            traceLabel: "执行多维质检",
            traceDetail: "得分 \(report.totalScore)/100",
            proposal: nil,
            qcScore: report.totalScore
        )
    }

    private static func runProposeChapter(_ args: [String: Any], project: NovelProject) -> ExecutionOutput {
        let title = stringArg(args, "title", fallback: "章节修改稿")
        let summary = stringArg(args, "summary", fallback: "Agent 已完成起草，请审阅。")
        let rawText = stringArg(args, "chapter_text")
        let idx = targetChapterIndex(args, project: project)
        let before = project.chapters[idx].text
        let report = QualityEngine.evaluate(text: rawText, project: project, chapterIndex: idx)
        let proposal = Proposal(
            kind: .chapterText, title: title, summary: summary, chapterIndex: idx,
            beforeText: before, afterText: rawText, afterQC: report.totalScore, qcReport: report
        )
        return ExecutionOutput(
            content: "已生成审阅提案（当前质检 \(report.totalScore)/100）。",
            traceLabel: "提交正文提案",
            traceDetail: "\(rawText.count) 字 · 质检 \(report.totalScore) 分",
            proposal: proposal,
            qcScore: report.totalScore
        )
    }

    private static func targetChapterIndex(_ args: [String: Any], project: NovelProject) -> Int {
        let number = (args["chapter_number"] as? Int) ?? (project.currentIndex + 1)
        return project.chapters.indices.contains(number - 1) ? number - 1 : project.currentIndex
    }

    private static func runProposeBranches(_ args: [String: Any]) -> ExecutionOutput {
        let title = stringArg(args, "title", fallback: "剧情分支推演")
        let summary = stringArg(args, "summary", fallback: "请选择下一步走向。")
        let rawOptions = args["options"] as? [[String: Any]] ?? []
        let options = rawOptions.compactMap(decodeBranchOption)
        let proposal = Proposal(kind: .plotBranches, title: title, summary: summary, branches: options)
        return ExecutionOutput(
            content: "已生成 \(options.count) 个剧情分支选项供作者拍板。",
            traceLabel: "推演剧情分支",
            traceDetail: "给出 \(options.count) 个走向方案",
            proposal: proposal,
            qcScore: nil
        )
    }

    private static func decodeBranchOption(_ item: [String: Any]) -> PlotBranchOption? {
        let title = stringArg(item, "title")
        guard !title.isEmpty else { return nil }
        return PlotBranchOption(
            title: title,
            tension: stringArg(item, "tension", fallback: "悬念推进"),
            consequence: stringArg(item, "consequence"),
            prompt: stringArg(item, "prompt", fallback: "按「\(title)」这个分支续写当前章节")
        )
    }

    private static func runProposeCodex(_ args: [String: Any]) -> ExecutionOutput {
        let title = stringArg(args, "title", fallback: "更新设定集与大纲")
        let summary = stringArg(args, "summary", fallback: "已整理新的设定内容，可一键入库。")
        let chars = decodeCharacters(args["characters"] as? [[String: Any]] ?? [])
        let threads = decodeThreads(args["threads"] as? [[String: Any]] ?? [])
        let chapters = decodeChapters(args["chapters"] as? [[String: Any]] ?? [])
        let kind: Proposal.Kind = (chars.isEmpty && threads.isEmpty && !chapters.isEmpty) ? .outlinePlan : .codexUpdate
        let proposal = Proposal(kind: kind, title: title, summary: summary, characters: chars, threads: threads, chapters: chapters)
        return ExecutionOutput(
            content: "已整理设定更新：\(chars.count) 个人物、\(threads.count) 条伏笔、\(chapters.count) 章大纲。",
            traceLabel: "生成设定集提案",
            traceDetail: "\(chars.count) 人物 · \(threads.count) 伏笔 · \(chapters.count) 章纲",
            proposal: proposal,
            qcScore: nil
        )
    }

    private static func decodeCharacters(_ items: [[String: Any]]) -> [CharacterCard] {
        items.compactMap { item in
            let name = stringArg(item, "name")
            guard !name.isEmpty else { return nil }
            return CharacterCard(
                name: name,
                role: stringArg(item, "role", fallback: "配角"),
                traits: stringArg(item, "traits"),
                status: stringArg(item, "status")
            )
        }
    }

    private static func decodeThreads(_ items: [[String: Any]]) -> [PlotThread] {
        items.compactMap { item in
            let title = stringArg(item, "title")
            guard !title.isEmpty else { return nil }
            return PlotThread(title: title, detail: stringArg(item, "detail"))
        }
    }

    private static func decodeChapters(_ items: [[String: Any]]) -> [ChapterDraftPlan] {
        items.compactMap { item in
            let title = stringArg(item, "title")
            guard !title.isEmpty else { return nil }
            return ChapterDraftPlan(title: title, outline: stringArg(item, "outline"))
        }
    }
}
