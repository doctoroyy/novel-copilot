import Foundation

protocol Writer: Sendable {
    func reply(_ prompt: String) async throws -> String
}

enum Action: String, Sendable {
    case extend = "续写一段"
    case rewrite = "润色结尾"
    case plan = "构思章纲"
    case tidy = "整理排版"
    case extract = "提取章纲"
}

enum Agent {
    typealias Progress = @Sendable (String) async -> Void

    static func run(_ action: Action, book: Book, goal: String = "", writer: Writer? = nil,
                    progress: Progress = { _ in }) async throws -> Proposal {
        try Task.checkCancellation()
        let chapter = book.chapter
        switch action {
        case .tidy, .extract: return try local(action, chapter)
        default: break
        }
        guard let writer else { throw StudioError("这台设备暂时无法使用端侧模型。") }
        let context = contextFor(book, goal)
        await progress("梳理人物与前情，拟定写作计划")
        let plan = try await respond(writer, "为「\(action.rawValue)」规划三个具体情节节拍，限120字。\n" + context)
        if action == .plan {
            return Proposal(target: .outline, before: chapter.outline, after: plan, steps: ["已根据前情与设定构思章纲"])
        }
        return try await draft(action, chapter, writer, context, plan, progress)
    }

    private static func respond(_ writer: Writer, _ prompt: String) async throws -> String {
        try Task.checkCancellation()
        let answer = try await writer.reply(prompt).clean
        try Task.checkCancellation()
        guard !answer.isEmpty else { throw StudioError("没有生成内容，请调整指令再试。") }
        return answer
    }

    private static func contextFor(_ book: Book, _ goal: String) -> String {
        let current = book.chapter
        let previous = book.chapters.prefix(book.index).last?.text ?? ""
        return """
        作者要求：\(goal.prefix(220))
        书名与章节：\(book.title.prefix(50)) · \(current.title.prefix(50))
        人物设定：\(book.notes.prefix(240))
        前章结尾：\(previous.suffix(200))
        本章提纲：\(current.outline.prefix(180))
        本章末段：\(current.text.suffix(500))
        """
    }

    private static func draft(_ action: Action, _ chapter: Chapter, _ writer: Writer,
                              _ context: String, _ plan: String, _ progress: Progress) async throws -> Proposal {
        let extending = action == .extend
        let instruction = extending ? "接着末段写约250字，不重复原文。" : "重写所给本章末段，保留事实。"
        let prompt = "\(context)\n按计划\(plan.prefix(180))，\(instruction)只返回正文。"
        var steps = ["写作计划\n" + plan]
        await progress("起草正文")
        var result = try await respond(writer, prompt)
        await progress("检查重复段落与引号")
        let problems = audit(result)
        if !problems.isEmpty {
            await progress("修订草稿")
            steps.append(contentsOf: problems)
            result = try await respond(writer, "修复\(problems.joined())，只返回修复后的完整正文。\n" + result)
            guard audit(result).isEmpty else { throw StudioError("修订后仍有问题，已保留原稿，请重试。") }
            steps.append("已修订一次")
        }
        steps.append("已检查重复段落与引号")
        let original = chapter.text
        let prefix = extending ? continuation(original) : String(original.dropLast(500))
        return Proposal(target: .text, before: original, after: prefix + result, steps: steps)
    }

    private static func continuation(_ original: String) -> String {
        original.isEmpty ? "" : original + "\n\n"
    }

    private static func unbalanced(_ text: String, _ open: Character, _ close: Character) -> Bool {
        text.count(where: { $0 == open }) != text.count(where: { $0 == close })
    }

    static func audit(_ text: String) -> [String] {
        let lines = text.paragraphs
        var issues = [String]()
        if zip(lines, lines.dropFirst()).contains(where: ==) { issues.append("发现相邻重复段落") }
        if unbalanced(text, "“", "”") { issues.append("双引号未配对") }
        if unbalanced(text, "《", "》") { issues.append("书名号未配对") }
        if text.contains("\"") { issues.append("包含半角双引号") }
        return issues
    }

    private static func convertQuotes(_ text: String) -> String? {
        let count = text.count(where: { $0 == "\"" })
        guard count != 0, count.isMultiple(of: 2) else { return nil }
        var open = true
        return String(text.map { ch in
            guard ch == "\"" else { return ch }
            defer { open.toggle() }
            return open ? "“" : "”"
        })
    }

    private static func tidy(_ lines: [String]) -> (text: String, steps: [String]) {
        var unique = [String]()
        for line in lines where unique.last != line { unique.append(line) }
        var steps = ["已整理段首、段尾和空行"]
        if unique.count < lines.count { steps.append("已移除相邻重复段落") }
        var text = unique.joined(separator: "\n\n")
        if let quoted = convertQuotes(text) {
            text = quoted
            steps.append("已将半角双引号转为中文引号")
        }
        return (text, steps + audit(text))
    }

    private static func local(_ action: Action, _ chapter: Chapter) throws -> Proposal {
        let lines = chapter.text.paragraphs
        guard !lines.isEmpty else { throw StudioError("请先写一段正文，或导入手稿。") }
        if action == .tidy {
            let result = tidy(lines)
            return Proposal(target: .text, before: chapter.text, after: result.text, steps: result.steps)
        }
        var seen = Set<String>()
        let outline = lines.filter { seen.insert($0).inserted }.enumerated().map {
            "\($0.offset + 1). \($0.element.prefix(32))"
        }
        return Proposal(target: .outline, before: chapter.outline, after: outline.joined(separator: "\n"),
                        steps: ["已摘录各段开头并去除重复段落"])
    }
}
