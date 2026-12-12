import Foundation

enum QualityEngine {
    static let passThreshold = 82

    private static let aiCliches = [
        "不禁", "微微一笑", "空气仿佛凝固", "瞳孔骤缩", "倒吸一口凉气",
        "深吸一口气", "心中涌起", "五味杂陈", "不可思议的是", "总而言之"
    ]

    private static let hookSignals = ["？", "?", "！", "!", "却", "突然", "门", "声音", "影子", "信", "血"]

    static func evaluate(text: String, project: NovelProject, chapterIndex: Int) -> QCReport {
        let trimmed = text.clean
        let lines = trimmed.paragraphs
        let dims = [
            scoreFormatting(text: trimmed, lines: lines),
            scoreCliches(text: trimmed),
            scoreHook(lines: lines),
            scorePacing(text: trimmed, lines: lines),
            scoreContinuity(text: trimmed, project: project)
        ]
        let total = dims.isEmpty ? 0 : dims.reduce(0) { $0 + $1.score } / dims.count
        let suggestions = dims.filter { $0.score < 85 }.map(\.note)
        return QCReport(totalScore: total, dimensions: dims, suggestions: suggestions)
    }

    static func tidyLocally(_ text: String) -> (text: String, notes: [String]) {
        let lines = text.paragraphs
        var unique = [String]()
        for line in lines where unique.last != line { unique.append(line) }
        var notes = ["已统一段首尾空白与段落空行"]
        if unique.count < lines.count { notes.append("已移除相邻重复段落") }
        var output = unique.joined(separator: "\n\n")
        if let converted = convertHalfWidthQuotes(output) {
            output = converted
            notes.append("已将半角双引号转为中文引号")
        }
        return (output, notes)
    }

    static func convertHalfWidthQuotes(_ text: String) -> String? {
        let count = text.count(where: { $0 == "\"" })
        guard count != 0, count.isMultiple(of: 2) else { return nil }
        var open = true
        return String(text.map { ch in
            guard ch == "\"" else { return ch }
            defer { open.toggle() }
            return open ? "“" : "”"
        })
    }

    private static func scoreFormatting(text: String, lines: [String]) -> QCDimension {
        var score = 100
        var issues = [String]()
        if zip(lines, lines.dropFirst()).contains(where: ==) {
            score -= 25
            issues.append("存在相邻重复段落")
        }
        if text.contains("\"") {
            score -= 15
            issues.append("包含半角双引号")
        }
        if unbalanced(text, "“", "”") || unbalanced(text, "《", "》") {
            score -= 20
            issues.append("中文引号或书名号未配对")
        }
        let note = issues.isEmpty ? "排版与标点规范" : issues.joined(separator: "，")
        return QCDimension(name: "标点排版", score: max(0, score), note: note)
    }

    private static func scoreCliches(text: String) -> QCDimension {
        let hits = aiCliches.filter { text.contains($0) }
        let score = max(40, 100 - hits.count * 15)
        let note = hits.isEmpty
            ? "文风自然，未命中常见 AI 套话"
            : "命中 AI 常见套话（\(hits.prefix(3).joined(separator: "、"))），建议改用具体动作细节"
        return QCDimension(name: "文风去AI腔", score: score, note: note)
    }

    private static func scoreHook(lines: [String]) -> QCDimension {
        guard let last = lines.last else {
            return QCDimension(name: "章末钩子", score: 0, note: "正文为空，缺少结尾悬念")
        }
        let hasSignal = hookSignals.contains { last.contains($0) }
        let punchy = last.count <= 65
        let score = (hasSignal ? 70 : 50) + (punchy ? 25 : 15)
        let note = score >= 85 ? "结尾凝练，有留白或悬念感" : "建议在末段制造悬念、反转或未解问题增强追读钩子"
        return QCDimension(name: "章末钩子", score: min(100, score), note: note)
    }

    private static func scorePacing(text: String, lines: [String]) -> QCDimension {
        guard !lines.isEmpty else {
            return QCDimension(name: "节奏密度", score: 0, note: "尚无正文内容")
        }
        let hasDialogue = text.contains("“") || text.contains("\"")
        let avgLen = text.count / lines.count
        var score = 70
        if hasDialogue { score += 15 }
        if avgLen <= 140 { score += 10 }
        if text.count >= 120 { score += 5 }
        let note = score >= 85 ? "对话与段落节奏舒适" : "可适当增加对话交锋或切分长段提升移动端阅读节奏"
        return QCDimension(name: "节奏密度", score: min(100, score), note: note)
    }

    private static func scoreContinuity(text: String, project: NovelProject) -> QCDimension {
        let anchors = project.characters.map(\.name) + project.threads.filter { !$0.resolved }.map { String($0.title.prefix(2)) }
        let cleanAnchors = anchors.filter { !$0.clean.isEmpty }
        guard !cleanAnchors.isEmpty else {
            return QCDimension(name: "设定承接", score: 85, note: "尚未建立设定词条，可在设定集补充人物与伏笔")
        }
        let matched = cleanAnchors.filter { text.contains($0) }.count
        let score = matched > 0 ? min(100, 75 + matched * 12) : 62
        let note = matched > 0 ? "已呼应 \(matched) 处人物或伏笔设定" : "本章未呼应设定集中的人物或待回收伏笔"
        return QCDimension(name: "设定承接", score: score, note: note)
    }

    private static func unbalanced(_ text: String, _ open: Character, _ close: Character) -> Bool {
        text.count(where: { $0 == open }) != text.count(where: { $0 == close })
    }
}
