import Testing
import Foundation
@testable import Manuscript

@Test func localLibrary() throws {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: url) }
    let store = Shelf(directory: url)
    #expect(try store.load().books.isEmpty)
    var book = Book(title: "  夜航 ", text: "潮声")
    #expect(book.title == "夜航")
    book.notes = "初秋"
    let one = book.chapter.id
    book.addChapter()
    #expect(book.chapter.title == "第 2 章")
    book.chapter.text = "下雨了"
    book.chapter.outline = "海上"
    #expect(book.count == 5)
    try store.write(book)
    #expect(try store.load().books == [book])
    #expect(book.manuscript == "夜航\n\n第 1 章\n\n潮声\n\n第 2 章\n\n下雨了")
    let copy = try Book.importing(Data(book.manuscript.utf8), name: "夜航")
    #expect(copy.chapter.text == book.manuscript)
    #expect(copy.id != book.id)
    #expect(throws: Error.self) { try Book.importing(Data([255]), name: "a") }
    #expect(throws: Error.self) { try Book.importing(Data("  ".utf8), name: "a") }
    book.select(one)
    #expect(book.chapter.text == "潮声")
    book.select(UUID())
    #expect(book.chapter.id == one)
    let bad = url.appendingPathComponent("broken.json")
    try Data("broken".utf8).write(to: bad)
    let mismatch = url.appendingPathComponent("\(UUID().uuidString).json")
    try JSONEncoder().encode(book).write(to: mismatch)
    let library = try store.load()
    #expect(Set(library.damaged) == Set(["broken.json", mismatch.lastPathComponent]))
    #expect(library.books.count == 1)
    try store.delete(book)
    #expect(try store.load().books.isEmpty)
    #expect(try Data(contentsOf: bad) == Data("broken".utf8))
    try FileManager.default.removeItem(at: mismatch)
}

@Test func reviewIsExplicitAndReversible() throws {
    var book = Book(title: "", text: "原文")
    #expect(book.title == "未命名作品")
    let proposal = Proposal(target: .text, before: "原文", after: "新文", steps: ["校对"])
    book.chapter.pending = proposal
    #expect(book.chapter.text == "原文")
    book.chapter.text = "手写"
    #expect(throws: Error.self) { try book.chapter.accept() }
    #expect(book.chapter.text == "手写")
    book.chapter.text = "原文"
    try book.chapter.accept()
    #expect(book.chapter.text == "新文")
    #expect(book.chapter.pending == nil)
    book.chapter.restore()
    #expect(book.chapter.text == "原文")
    book.chapter.pending = Proposal(target: .outline, before: "", after: "计划", steps: [])
    try book.chapter.accept()
    #expect(book.chapter.outline == "计划")
    #expect(book.chapter.text == "原文")
    book.chapter.restore()
    #expect(book.chapter.outline == "")
}

@Test func restoreRespectsEdits() throws {
    var c = Chapter(title: "夜")
    #expect(!c.canRestore)
    c.restore()
    c.pending = Proposal(target: .text, before: "", after: "破晓", steps: [])
    try c.accept()
    c.text = "新手稿"
    c.restore()
    #expect(c.text == "新手稿")
}

@Test func orderAndIsolation() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = Shelf(directory: dir.appendingPathComponent("Shelf"))
    _ = try store.load()
    var a = Book(title: "A")
    var b = Book(title: "B")
    b.updated = a.updated
    try store.write(a)
    try store.write(b)
    let stable = try store.load().books
    let order = try FileManager.default.contentsOfDirectory(at: store.directory, includingPropertiesForKeys: nil)
    #expect(stable.map(\.id.uuidString) == order.map { $0.deletingPathExtension().lastPathComponent })
    a.updated = b.updated.addingTimeInterval(1)
    try store.write(a)
    #expect(try store.load().books == [a,b])
}

@Test func removeChapterKeepsValidSelection() {
    var book = Book(title: "夜航", text: "一")
    let first = book.chapter.id
    let keepOnly = book.removeChapter(first)
    #expect(!keepOnly)
    #expect(book.chapters.count == 1)

    book.addChapter()
    let second = book.chapter.id
    book.chapter.text = "二"
    book.addChapter()
    let third = book.chapter.id
    book.chapter.text = "三"

    book.select(first)
    let removedLast = book.removeChapter(third)
    #expect(removedLast)
    #expect(book.chapter.id == first)
    #expect(book.chapters.count == 2)

    let removedFirst = book.removeChapter(first)
    #expect(removedFirst)
    #expect(book.chapter.id == second)
    #expect(book.chapters.count == 1)

    book.addChapter()
    let fourth = book.chapter.id
    let removedCurrent = book.removeChapter(fourth)
    #expect(removedCurrent)
    #expect(book.chapter.id == second)

    book.addChapter()
    let fifth = book.chapter.id
    let removedEarlier = book.removeChapter(second)
    #expect(removedEarlier)
    #expect(book.chapter.id == fifth)

    let missing = book.removeChapter(UUID())
    #expect(!missing)
}

@Test func proposalDiffIdentifiesParagraphChanges() {
    let unchanged = Proposal(target: .text, before: "甲\n\n乙", after: "甲\n\n乙", steps: [])
    #expect(unchanged.changes == [.same("甲"), .same("乙")])

    let edited = Proposal(target: .text, before: "甲\n\n旧段\n\n丙", after: "甲\n\n新段\n\n丁\n\n丙", steps: [])
    #expect(edited.changes == [.same("甲"), .removed("旧段"), .added("新段"), .added("丁"), .same("丙")])

    let appended = Proposal(target: .text, before: "", after: "开篇", steps: [])
    #expect(appended.changes == [.added("开篇")])

    let cleared = Proposal(target: .text, before: "旧稿", after: "", steps: [])
    #expect(cleared.changes == [.removed("旧稿")])
}

