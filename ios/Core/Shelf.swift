import Foundation

struct Shelf {
    let directory: URL

    private func file(_ book: Book) -> URL {
        directory.appendingPathComponent(book.id.uuidString + ".json")
    }

    func load() throws -> (books: [Book], damaged: [String]) {
        let manager = FileManager.default
        try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        var books = [Book]()
        var damaged = [String]()
        for url in try manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
            where url.pathExtension == "json" {
            do {
                books.append(try read(url))
            } catch {
                damaged.append(url.lastPathComponent)
            }
        }
        return (books.sorted { $0.updated > $1.updated }, damaged)
    }

    private func read(_ url: URL) throws -> Book {
        let book = try JSONDecoder().decode(Book.self, from: Data(contentsOf: url))
        guard file(book).lastPathComponent == url.lastPathComponent,
              book.chapters.indices.contains(book.index) else { throw CocoaError(.fileReadCorruptFile) }
        return book
    }

    func write(_ book: Book) throws {
        try JSONEncoder().encode(book).write(to: file(book), options: .atomic)
    }

    func delete(_ book: Book) throws {
        try FileManager.default.removeItem(at: file(book))
    }
}
