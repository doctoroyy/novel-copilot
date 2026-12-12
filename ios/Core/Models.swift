import Foundation

extension String {
    var clean: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var paragraphs: [String] {
        split(whereSeparator: \.isNewline).map { String($0).clean }.filter { !$0.isEmpty }
    }
}

struct StudioError: LocalizedError, Equatable, Sendable {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

struct CharacterCard: Identifiable, Codable, Equatable, Sendable {
    var id = UUID()
    var name: String
    var role: String
    var traits: String
    var status: String
}

struct PlotThread: Identifiable, Codable, Equatable, Sendable {
    var id = UUID()
    var title: String
    var detail: String
    var resolved = false
}

struct PlotBranchOption: Identifiable, Codable, Equatable, Sendable {
    var id = UUID()
    var title: String
    var tension: String
    var consequence: String
    var prompt: String
}

struct ChapterDraftPlan: Identifiable, Codable, Equatable, Sendable {
    var id = UUID()
    var title: String
    var outline: String
}

struct QCDimension: Identifiable, Codable, Equatable, Sendable {
    var id: String { name }
    let name: String
    let score: Int
    let note: String
}

struct QCReport: Codable, Equatable, Sendable {
    let totalScore: Int
    let dimensions: [QCDimension]
    let suggestions: [String]
}

struct DiffParagraph: Identifiable, Equatable, Sendable {
    enum Kind: Equatable, Sendable { case same, removed, added }
    let id: Int
    let kind: Kind
    let text: String
}

struct Proposal: Identifiable, Codable, Equatable, Sendable {
    enum Kind: String, Codable, Sendable {
        case chapterText
        case chapterOutline
        case codexUpdate
        case outlinePlan
        case plotBranches
    }

    var id = UUID()
    var kind: Kind
    var title: String
    var summary: String
    var chapterIndex: Int?
    var beforeText: String = ""
    var afterText: String = ""
    var beforeQC: Int?
    var afterQC: Int?
    var qcReport: QCReport?
    var characters: [CharacterCard] = []
    var threads: [PlotThread] = []
    var chapters: [ChapterDraftPlan] = []
    var branches: [PlotBranchOption] = []
    var applied = false

    var diff: [DiffParagraph] {
        Self.computeDiff(before: beforeText, after: afterText)
    }

    static func computeDiff(before: String, after: String) -> [DiffParagraph] {
        let old = before.paragraphs
        let new = after.paragraphs
        let (removed, inserted) = diffOffsets(new.difference(from: old))
        var rows = [DiffParagraph]()
        var b = 0, a = 0
        while b < old.count || a < new.count {
            if removed.contains(b) {
                rows.append(DiffParagraph(id: rows.count, kind: .removed, text: old[b]))
                b += 1
            } else if inserted.contains(a) {
                rows.append(DiffParagraph(id: rows.count, kind: .added, text: new[a]))
                a += 1
            } else {
                rows.append(DiffParagraph(id: rows.count, kind: .same, text: new[a]))
                b += 1
                a += 1
            }
        }
        return rows
    }

    private static func diffOffsets(_ diff: CollectionDifference<String>) -> (Set<Int>, Set<Int>) {
        var removed = Set<Int>()
        var inserted = Set<Int>()
        for step in diff {
            if case .remove(let offset, _, _) = step { removed.insert(offset) }
            if case .insert(let offset, _, _) = step { inserted.insert(offset) }
        }
        return (removed, inserted)
    }
}

struct ToolTraceStep: Identifiable, Codable, Equatable, Sendable {
    enum Status: String, Codable, Sendable { case running, done, failed }
    var id = UUID()
    var tool: String
    var label: String
    var detail: String
    var status: Status
    var durationMs: Int = 0
}

struct AgentMessage: Identifiable, Codable, Equatable, Sendable {
    enum Role: String, Codable, Sendable { case user, assistant }
    var id = UUID()
    var role: Role
    var content: String
    var traces: [ToolTraceStep] = []
    var proposal: Proposal?
    var createdAt = Date()
}

struct Chapter: Identifiable, Codable, Equatable, Sendable {
    enum Status: String, Codable, Sendable {
        case draft = "草稿"
        case review = "待审"
        case approved = "已定稿"
    }

    var id = UUID()
    var title: String
    var text = ""
    var outline = ""
    var summary = ""
    var status: Status = .draft
    var qcReport: QCReport?
    var lastAppliedBefore: String?
    var lastAppliedAfter: String?

    var canUndo: Bool {
        guard let after = lastAppliedAfter, lastAppliedBefore != nil else { return false }
        return text == after
    }

    mutating func applyText(_ newText: String, report: QCReport? = nil) {
        lastAppliedBefore = text
        lastAppliedAfter = newText
        text = newText
        status = .review
        if let report { qcReport = report }
    }

    mutating func undoLastApply() {
        guard canUndo, let previous = lastAppliedBefore else { return }
        text = previous
        lastAppliedBefore = nil
        lastAppliedAfter = nil
    }
}

struct NovelProject: Identifiable, Codable, Equatable, Sendable {
    var id = UUID()
    var title: String
    var genre: String = "悬疑奇幻"
    var bible: String = ""
    var styleGuide: String = ""
    var characters: [CharacterCard] = []
    var threads: [PlotThread] = []
    var chapters: [Chapter]
    var currentIndex: Int = 0
    var messages: [AgentMessage] = []
    var updatedAt = Date()

    init(title: String, genre: String = "悬疑奇幻", text: String = "") {
        self.title = title.clean.isEmpty ? "未命名作品" : title.clean
        self.genre = genre
        self.chapters = [Chapter(title: "第 1 章", text: text)]
    }

    var currentChapter: Chapter {
        get { chapters[currentIndex] }
        set { chapters[currentIndex] = newValue }
    }

    var totalWordCount: Int {
        chapters.reduce(0) { $0 + $1.text.count }
    }

    mutating func selectChapter(_ id: UUID) {
        if let idx = chapters.firstIndex(where: { $0.id == id }) {
            currentIndex = idx
        }
    }

    mutating func addChapter(title: String? = nil, outline: String = "") {
        let name = title?.clean.isEmpty == false ? title!.clean : "第 \(chapters.count + 1) 章"
        chapters.append(Chapter(title: name, outline: outline))
        currentIndex = chapters.count - 1
    }

    @discardableResult
    mutating func removeChapter(_ id: UUID) -> Bool {
        guard chapters.count > 1, let pos = chapters.firstIndex(where: { $0.id == id }) else { return false }
        chapters.remove(at: pos)
        if currentIndex >= pos, currentIndex > 0 { currentIndex -= 1 }
        return true
    }

    mutating func apply(_ proposal: Proposal) throws {
        switch proposal.kind {
        case .chapterText:
            let idx = validIndex(proposal.chapterIndex)
            let report = proposal.qcReport ?? QualityEngine.evaluate(
                text: proposal.afterText, project: self, chapterIndex: idx
            )
            chapters[idx].applyText(proposal.afterText, report: report)
        case .chapterOutline:
            let idx = validIndex(proposal.chapterIndex)
            chapters[idx].outline = proposal.afterText
        case .codexUpdate:
            mergeCodex(characters: proposal.characters, threads: proposal.threads)
        case .outlinePlan:
            applyOutlinePlan(proposal.chapters)
        case .plotBranches:
            break
        }
        markProposalApplied(proposal.id)
    }

    private func validIndex(_ requested: Int?) -> Int {
        guard let idx = requested, chapters.indices.contains(idx) else { return currentIndex }
        return idx
    }

    private mutating func mergeCodex(characters incomingChars: [CharacterCard], threads incomingThreads: [PlotThread]) {
        for card in incomingChars {
            if let existing = characters.firstIndex(where: { $0.name == card.name }) {
                characters[existing] = card
            } else {
                characters.append(card)
            }
        }
        for thread in incomingThreads {
            if let existing = threads.firstIndex(where: { $0.title == thread.title }) {
                threads[existing] = thread
            } else {
                threads.append(thread)
            }
        }
    }

    private mutating func applyOutlinePlan(_ plan: [ChapterDraftPlan]) {
        guard !plan.isEmpty else { return }
        for (offset, item) in plan.enumerated() {
            if offset < chapters.count {
                chapters[offset].title = item.title
                chapters[offset].outline = item.outline
            } else {
                chapters.append(Chapter(title: item.title, outline: item.outline))
            }
        }
    }

    private mutating func markProposalApplied(_ id: UUID) {
        if let idx = messages.firstIndex(where: { $0.proposal?.id == id }) {
            messages[idx].proposal?.applied = true
        }
    }

    var exportedManuscript: String {
        ([title] + chapters.flatMap { [$0.title, $0.text] }).joined(separator: "\n\n")
    }

    static func importing(_ data: Data, name: String) throws -> NovelProject {
        guard let text = String(data: data, encoding: .utf8), !text.clean.isEmpty else {
            throw StudioError("请选择有内容的 UTF-8 文本文件。")
        }
        return NovelProject(title: name, text: text)
    }

    static func sample() -> NovelProject {
        var project = NovelProject(
            title: "雾中的来信",
            genre: "悬疑 · 孤岛怪谈",
            text: """
            船靠岸时，雾还没有散。
            林遥从邮袋底下摸到一封信。信封潮得发软，邮戳却是明天的日期。
            "你还记得那座灯塔吗？"摆渡人问。
            她没抬头。信封上是她自己的字迹。
            """
        )
        project.bible = "故事发生在常年被海雾封锁的青屿岛。十年前北岸灯塔无故熄灭，岛上只剩最后一名邮差林遥。每周三靠岸的渡船会送来无法解释的未来信件。"
        project.styleGuide = "克制冷峻、画面感强、短句推进、避免堆砌心理独白与AI套话。"
        project.characters = [
            CharacterCard(name: "林遥", role: "主角 · 孤岛邮差", traits: "冷静、警觉、记忆有缺口", status: "刚收到寄自明天的亲笔信"),
            CharacterCard(name: "老周", role: "摆渡人", traits: "寡言、知晓十年前灯塔内情", status: "在渡口试探林遥")
        ]
        project.threads = [
            PlotThread(title: "明日邮戳的亲笔信", detail: "信封上有林遥自己的字迹，邮戳却是明天", resolved: false),
            PlotThread(title: "十年前熄灭的北岸灯塔", detail: "岛民讳莫如深，摆渡人刻意提起", resolved: false)
        ]
        project.chapters[0].title = "第 1 章  渡口"
        project.chapters[0].outline = "渡船靠岸，林遥发现邮戳为明天的亲笔信，摆渡人试探灯塔往事。"
        project.chapters[0].qcReport = QualityEngine.evaluate(
            text: project.chapters[0].text, project: project, chapterIndex: 0
        )
        return project
    }
}

enum ProviderKind: String, Codable, CaseIterable, Sendable {
    case openAICompatible = "OpenAI 兼容"
    case anthropic = "Anthropic"
    case appleOnDevice = "Apple 端侧"
}

struct ProviderPreset: Identifiable, Sendable {
    let id: String
    let name: String
    let kind: ProviderKind
    let baseURL: String
    let defaultModel: String
    let subtitle: String

    static let all: [ProviderPreset] = [
        ProviderPreset(id: "deepseek", name: "DeepSeek", kind: .openAICompatible,
                       baseURL: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat",
                       subtitle: "中文网文性价比极高"),
        ProviderPreset(id: "openai", name: "OpenAI", kind: .openAICompatible,
                       baseURL: "https://api.openai.com/v1", defaultModel: "gpt-4.1",
                       subtitle: "工具调用与长文稳定"),
        ProviderPreset(id: "anthropic", name: "Claude", kind: .anthropic,
                       baseURL: "https://api.anthropic.com", defaultModel: "claude-sonnet-4-5-20250929",
                       subtitle: "细腻文风与深度推理"),
        ProviderPreset(id: "qwen", name: "通义千问 (百炼)", kind: .openAICompatible,
                       baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1", defaultModel: "qwen-plus",
                       subtitle: "国内直连速度快"),
        ProviderPreset(id: "openrouter", name: "OpenRouter", kind: .openAICompatible,
                       baseURL: "https://openrouter.ai/api/v1", defaultModel: "anthropic/claude-sonnet-4",
                       subtitle: "一站切换多家模型"),
        ProviderPreset(id: "ollama", name: "本机 / 局域网 Ollama", kind: .openAICompatible,
                       baseURL: "http://127.0.0.1:11434/v1", defaultModel: "qwen2.5:14b",
                       subtitle: "完全私有局域网模型"),
        ProviderPreset(id: "apple", name: "Apple 端侧模型", kind: .appleOnDevice,
                       baseURL: "", defaultModel: "system-default",
                       subtitle: "无需 API Key，需设备支持 Apple 智能")
    ]
}

struct ProviderConfig: Codable, Equatable, Sendable {
    var presetId: String = "deepseek"
    var name: String = "DeepSeek"
    var kind: ProviderKind = .openAICompatible
    var baseURL: String = "https://api.deepseek.com/v1"
    var model: String = "deepseek-chat"

    mutating func apply(_ preset: ProviderPreset) {
        presetId = preset.id
        name = preset.name
        kind = preset.kind
        baseURL = preset.baseURL
        model = preset.defaultModel
    }
}
