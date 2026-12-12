import SwiftUI

struct LibraryView: View {
    @State private var library = Library()
    @State private var path = [UUID]()
    @State private var creating = false
    @State private var title = ""
    @State private var importing = false
    @State private var privacy = false
    @State private var removing: Book?
    @Environment(\.scenePhase) private var phase

    private var recent: [Book] { library.books.sorted { $0.updated > $1.updated } }

    var body: some View {
        NavigationStack(path: $path) {
            shelf
                .navigationDestination(for: UUID.self) { id in
                    if let index = library.books.firstIndex(where: { $0.id == id }) {
                        Editor(book: $library.books[index], library: library)
                    }
                }
                .sheet(isPresented: $privacy) { PrivacyView() }
                .fileImporter(isPresented: $importing, allowedContentTypes: [.plainText]) { result in
                    if let book = library.read(result) { open(book) }
                }
                .alert("新建作品", isPresented: $creating) {
                    TextField("作品名称", text: $title)
                    Button("开始写作") { open(Book(title: title)) }
                    Button("取消", role: .cancel) {}
                }
        }
        .onChange(of: phase) { if phase != .active { library.dirty.forEach(library.flush) } }
        .alert("本机书稿", isPresented: .init(get: { library.problem != nil }, set: { _ in library.problem = nil })) {
            Button("知道了") {}
        } message: { Text(library.problem ?? "") }
    }

    private func open(_ book: Book) {
        library.insert(book)
        path.append(book.id)
    }

    private var shelf: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                masthead
                Cover(book: recent.first) {
                    if let book = recent.first { path.append(book.id) } else { create() }
                }
                shelfActions
                Divider()
                catalog
            }
            .padding(.horizontal, 22).padding(.vertical, 18)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .background(Color.paper.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .confirmationDialog("删除《\(removing?.title ?? "")》及全部章节？此操作无法撤销。",
                            isPresented: .init(get: { removing != nil }, set: { _ in removing = nil }),
                            titleVisibility: .visible, presenting: removing) { book in
            Button("从本机删除", role: .destructive) { library.remove(book) }
        }
    }

    private var masthead: some View {
        HStack {
            Text("文").font(.song(21).bold()).padding(5).foregroundStyle(Color.paper)
                .background(Color.seal, in: RoundedRectangle(cornerRadius: 5))
            Text("Novel Copilot").font(.system(.title2, design: .serif, weight: .semibold))
            Spacer()
            Button("隐私与设备", systemImage: "info.circle") { privacy = true }
                .labelStyle(.iconOnly).font(.title2)
        }.foregroundStyle(Color.ink)
    }

    private func create() { title = ""; creating = true }

    private var shelfActions: some View {
        HStack(spacing: 14) {
            Button(action: create) { Label("新建作品", systemImage: "square.and.pencil").frame(maxWidth: .infinity) }
                .buttonStyle(.borderedProminent)
            Button { importing = true } label: {
                Label("导入文本", systemImage: "square.and.arrow.down").frame(maxWidth: .infinity)
            }.buttonStyle(.bordered).tint(.ink)
        }.controlSize(.large)
    }

    @ViewBuilder private var catalog: some View {
        if library.books.isEmpty {
            Text("试试写作助手").font(.song(22).bold()).foregroundStyle(Color.ink)
            Button { open(Self.sample) } label: {
                HStack(spacing: 14) {
                    Image(systemName: "book.pages").font(.title).foregroundStyle(Color.seal)
                    VStack(alignment: .leading, spacing: 7) {
                        Text("雾中的来信").font(.song(19).bold())
                        Text("打开示例，整理段落并审阅修改").font(.subheadline).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Image(systemName: "chevron.right").foregroundStyle(.secondary)
                }.padding().background(Color.sheet, in: RoundedRectangle(cornerRadius: 14))
            }.buttonStyle(.plain).accessibilityIdentifier("sample")
        } else {
            Text("我的作品  ·  \(recent.count)").font(.song(21).bold()).foregroundStyle(Color.ink)
            ForEach(recent) { book in row(book); Divider() }
        }
    }

    private func row(_ book: Book) -> some View {
        HStack {
            Button { path.append(book.id) } label: {
                VStack(alignment: .leading, spacing: 8) {
                    Text(book.title).font(.song(20).bold()).lineLimit(2)
                    Text("\(book.chapters.count) 章    \(book.count) 字    \(book.updated.formatted(.relative(presentation: .named)))")
                        .font(.footnote).foregroundStyle(.secondary)
                }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }.buttonStyle(.plain)
            Menu {
                Button("删除作品", systemImage: "trash", role: .destructive) { removing = book }
            } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44) }
        }
    }

    private static var sample: Book {
        var book = Book(title: "雾中的来信", text: """
        船靠岸时，雾还没有散。
        林遥从邮袋底下摸到一封信。信封潮得发软，邮戳却是明天的日期。
        "你还记得那座灯塔吗？"摆渡人问。
        她没抬头。信封上是她自己的字迹。
        """)
        book.notes = "林遥是岛上最后一名邮差。北岸的灯塔在十年前熄灭。"
        book.chapter.title = "第一章  渡口"
        return book
    }
}

struct Cover: View {
    let book: Book?
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 15) {
                Label("保存在本机", systemImage: "lock").font(.footnote).opacity(0.85)
                Text(book?.title ?? "从第一句开始").font(.song(32).bold()).lineLimit(2)
                Text(book?.chapter.title ?? "写下灵感，让助手一起打磨。").font(.subheadline)
                Spacer(minLength: 32)
                Label(book == nil ? "开始写作" : "继续写作", systemImage: "arrow.right")
                    .font(.headline).labelStyle(.titleAndIcon)
            }.padding(24).frame(maxWidth: .infinity, minHeight: 250, alignment: .leading)
                .foregroundStyle(.white).background { Landscape() }
                .clipShape(RoundedRectangle(cornerRadius: 18))
        }.buttonStyle(.plain).accessibilityIdentifier("resume")
    }
}

struct Landscape: View {
    var body: some View {
        Canvas { context, size in
            let w = size.width, h = size.height
            context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(Color(red: 0.07, green: 0.22, blue: 0.22)))
            context.fill(Path(ellipseIn: CGRect(x: w * 0.78, y: h * 0.47, width: 48, height: 48)),
                         with: .color(Color(red: 0.98, green: 0.71, blue: 0.48)))
            for n in 0..<6 {
                var path = Path()
                path.move(to: CGPoint(x: 0, y: h))
                for i in 0...150 {
                    let x = CGFloat(i) / 150
                    let phase = CGFloat(n) * 1.8
                    let ripple = sin(12*x + phase) * 0.065 + cos(31*x - phase) * 0.024 + sin(98*x) * 0.006
                    let y = 0.86 - x * 0.32 + CGFloat(n) * 0.065 + ripple
                    path.addLine(to: CGPoint(x: x*w, y: y*h))
                }
                path.addLine(to: CGPoint(x: w, y: h))
                let color = Color(red: 0.53, green: 0.71, blue: 0.65)
                context.fill(path, with: .color(n < 3 ? color.opacity(0.27) : Color.black.opacity(0.24)))
            }
        }
    }
}
