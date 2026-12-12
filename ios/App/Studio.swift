import SwiftUI
import UniformTypeIdentifiers

@main
struct NovelCopilotApp: App {
    var body: some Scene {
        WindowGroup { LibraryView().tint(.seal) }
    }
}

extension Color {
    static let seal = Color.adaptive(0xAC412D, 0xFF9976)
    static let paper = Color.adaptive(0xF7F4EC, 0x191E1D)
    static let ink = Color.adaptive(0x163B38, 0xDDE7DC)
    static let sheet = Color.adaptive(0xFFFEF9, 0x242B29)
    static let addedBg = Color.adaptive(0xE6F3EB, 0x1D332B)
    static let addedInk = Color.adaptive(0x1E6B47, 0x7EDBA8)
    static let removedBg = Color.adaptive(0xFAECE8, 0x3A2320)
    static let removedInk = Color.adaptive(0xA63A2B, 0xFF9A8B)

    static func adaptive(_ light: Int, _ dark: Int) -> Color {
        Color(uiColor: UIColor { style in
            let rgb = style.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                           blue: CGFloat(rgb & 255) / 255, alpha: 1)
        })
    }
}

extension Font {
    static func song(_ size: CGFloat) -> Font { .custom("Songti SC", size: size, relativeTo: .body) }
}

@MainActor @Observable
final class Library {
    private let shelf = Shelf(directory: URL.applicationSupportDirectory.appending(path: "Manuscripts"))
    var books = [Book]()
    var problem: String?
    var dirty = Set<UUID>()
    private var saves = [UUID: Task<Void, Never>]()

    init() {
        do {
            let contents = try shelf.load()
            books = contents.books
            if !contents.damaged.isEmpty {
                problem = "以下文件无法读取，原件已保留。\n" + contents.damaged.joined(separator: "\n")
            }
        } catch { problem = error.localizedDescription }
    }

    func insert(_ book: Book) {
        books.insert(book, at: 0)
        dirty.insert(book.id)
        flush(book.id)
    }

    func schedule(_ id: UUID) {
        dirty.insert(id)
        saves[id]?.cancel()
        saves[id] = Task {
            do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
            flush(id)
        }
    }

    func flush(_ id: UUID) {
        saves.removeValue(forKey: id)?.cancel()
        guard dirty.contains(id), let i = books.firstIndex(where: { $0.id == id }) else { return }
        books[i].updated = Date()
        do {
            try shelf.write(books[i])
            dirty.remove(id)
        } catch { problem = "保存失败，请释放空间后重试。\n" + error.localizedDescription }
    }

    func remove(_ book: Book) {
        do {
            try shelf.delete(book)
            saves.removeValue(forKey: book.id)?.cancel()
            dirty.remove(book.id)
            books.removeAll { $0.id == book.id }
        } catch { problem = error.localizedDescription }
    }

    func read(_ result: Result<URL, Error>) -> Book? {
        do {
            let url = try result.get()
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            return try Book.importing(Data(contentsOf: url), name: url.deletingPathExtension().lastPathComponent)
        } catch { problem = error.localizedDescription; return nil }
    }
}

struct TextFile: FileDocument {
    static let readableContentTypes = [UTType.plainText]
    let text: String
    init(_ text: String) { self.text = text }
    init(configuration: ReadConfiguration) throws {
        text = String(decoding: configuration.file.regularFileContents ?? Data(), as: UTF8.self)
    }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: Data(text.utf8))
    }
}
