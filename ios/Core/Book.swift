import Foundation

extension String {
    var clean: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var paragraphs: [String] {
        split(whereSeparator: \.isNewline).map { String($0).clean }.filter { !$0.isEmpty }
    }
}

struct Proposal: Codable, Equatable, Sendable {
    enum Target: String, Codable { case text, outline }
    enum Change: Equatable, Sendable { case same(String), removed(String), added(String) }
    let target: Target
    let before: String
    let after: String
    let steps: [String]

    var changes: [Change] {
        let old = before.paragraphs, new = after.paragraphs
        let (removed, inserted) = Self.offsets(new.difference(from: old))
        var result = [Change]()
        var b = 0, a = 0
        while b < old.count || a < new.count {
            if removed.contains(b) { result.append(.removed(old[b])); b += 1 }
            else if inserted.contains(a) { result.append(.added(new[a])); a += 1 }
            else { result.append(.same(new[a])); b += 1; a += 1 }
        }
        return result
    }

    private static func offsets(_ diff: CollectionDifference<String>) -> (Set<Int>, Set<Int>) {
        var removed = Set<Int>(), inserted = Set<Int>()
        for step in diff {
            if case .remove(let offset, _, _) = step { removed.insert(offset) }
            if case .insert(let offset, _, _) = step { inserted.insert(offset) }
        }
        return (removed, inserted)
    }
}

struct Chapter: Identifiable, Codable, Equatable, Sendable {
    var id = UUID()
    var title: String
    var text = ""
    var outline = ""
    var pending: Proposal?
    private(set) var applied: Proposal?

    mutating func accept() throws {
        guard let change = pending, content(change) == change.before else {
            throw StudioError("原稿已变化。请保留手写内容，重新运行任务。")
        }
        replace(change, with: change.after)
        applied = change
        pending = nil
    }

    var canRestore: Bool {
        guard let applied else { return false }
        return content(applied) == applied.after
    }

    mutating func restore() {
        guard canRestore, let applied else { return }
        replace(applied, with: applied.before)
        self.applied = nil
    }

    private func content(_ change: Proposal) -> String {
        change.target == .text ? text : outline
    }

    private mutating func replace(_ change: Proposal, with value: String) {
        if change.target == .text { text = value } else { outline = value }
    }
}

struct Book: Identifiable, Codable, Equatable, Sendable {
    var id = UUID()
    var title: String
    var notes = ""
    var updated = Date()
    private(set) var chapters: [Chapter]
    private(set) var index = 0

    init(title: String, text: String = "") {
        self.title = title.clean.isEmpty ? "未命名作品" : title.clean
        chapters = [Chapter(title: "第 1 章", text: text)]
    }

    var chapter: Chapter {
        get { chapters[index] }
        set { chapters[index] = newValue }
    }

    var count: Int { chapters.reduce(0) { $0 + $1.text.count } }

    mutating func select(_ id: UUID) {
        if let next = chapters.firstIndex(where: { $0.id == id }) { index = next }
    }

    mutating func addChapter() {
        index = chapters.count
        chapters.append(Chapter(title: "第 \(index + 1) 章"))
    }

    @discardableResult
    mutating func removeChapter(_ id: UUID) -> Bool {
        guard chapters.count > 1, let pos = chapters.firstIndex(where: { $0.id == id }) else { return false }
        chapters.remove(at: pos)
        if index >= pos, index > 0 { index -= 1 }
        return true
    }

    var manuscript: String {
        ([title] + chapters.flatMap { [$0.title, $0.text] }).joined(separator: "\n\n")
    }

    static func importing(_ data: Data, name: String) throws -> Book {
        guard let text = String(data: data, encoding: .utf8), !text.clean.isEmpty else {
            throw StudioError("请选择有内容的 UTF-8 文本文件。")
        }
        return Book(title: name, text: text)
    }
}

struct StudioError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}
