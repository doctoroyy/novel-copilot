import Foundation

struct ProjectStore {
    let directory: URL

    private func file(for project: NovelProject) -> URL {
        directory.appendingPathComponent(project.id.uuidString + ".json")
    }

    func loadAll() throws -> (projects: [NovelProject], damaged: [String]) {
        let manager = FileManager.default
        try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        var projects = [NovelProject]()
        var damaged = [String]()
        for url in try manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
            where url.pathExtension == "json" {
            do {
                projects.append(try read(url))
            } catch {
                damaged.append(url.lastPathComponent)
            }
        }
        return (projects.sorted { $0.updatedAt > $1.updatedAt }, damaged)
    }

    private func read(_ url: URL) throws -> NovelProject {
        let project = try JSONDecoder().decode(NovelProject.self, from: Data(contentsOf: url))
        guard file(for: project).lastPathComponent == url.lastPathComponent,
              project.chapters.indices.contains(project.currentIndex) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return project
    }

    func save(_ project: NovelProject) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(project).write(to: file(for: project), options: .atomic)
    }

    func delete(_ project: NovelProject) throws {
        try FileManager.default.removeItem(at: file(for: project))
    }
}
