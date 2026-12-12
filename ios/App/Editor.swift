import SwiftUI

struct Editor: View {
    @Binding var book: Book
    let library: Library
    @State private var assistant = false
    @State private var chapters = false
    @State private var exporting = false
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            heading.padding(.horizontal, 22)
            Divider()
            TextEditor(text: $book.chapter.text)
                .id(book.chapter.id)
                .accessibilityIdentifier("manuscript")
                .font(.song(20)).lineSpacing(8)
                .scrollContentBackground(.hidden)
                .padding(.horizontal, 17)
                .focused($focused)
                .scrollDismissesKeyboard(.interactively)
                .overlay(alignment: .topLeading) { placeholder }
            footer
        }
        .frame(maxWidth: 800).frame(maxWidth: .infinity)
        .background(Color.paper.ignoresSafeArea())
        .navigationTitle(book.title).navigationBarTitleDisplayMode(.inline)
        .toolbar { controls }
        .sheet(isPresented: $chapters) { Contents(book: $book) }
        .sheet(isPresented: $assistant) { Assistant(book: $book) }
        .fileExporter(isPresented: $exporting, document: TextFile(book.manuscript),
                      contentType: .plainText, defaultFilename: book.title) { result in
            if case .failure(let error) = result { library.problem = error.localizedDescription }
        }
        .onChange(of: book) { old, new in
            guard old.updated == new.updated else { return }
            let urgent = old.chapters.count != new.chapters.count || old.chapter.applied != new.chapter.applied
            if urgent {
                library.dirty.insert(new.id)
                library.flush(new.id)
            } else {
                library.schedule(new.id)
            }
        }
        .onDisappear { library.flush(book.id) }
    }

    @ViewBuilder private var placeholder: some View {
        if book.chapter.text.isEmpty {
            Text("在这里写下第一句…").foregroundStyle(.secondary)
                .font(.song(20)).padding(.leading, 22).padding(.top, 8).allowsHitTesting(false)
        }
    }

    private var heading: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("\(book.chapter.text.count) 字").monospacedDigit()
                Text("·")
                if library.dirty.contains(book.id) {
                    Button("待保存 · 立即保存") { library.flush(book.id) }
                } else { Text("已保存到本机") }
                Spacer()
                if book.chapter.canRestore {
                    Button("撤销采纳", systemImage: "arrow.uturn.backward") { book.chapter.restore() }
                        .accessibilityIdentifier("undoProposal")
                }
            }.font(.footnote).foregroundStyle(.secondary)
            TextField("章节标题", text: $book.chapter.title).font(.song(25).bold())
                .accessibilityIdentifier("chapterTitle").focused($focused)
        }.padding(.top, 12)
    }

    @ToolbarContentBuilder private var controls: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button("章节和设定", systemImage: "list.bullet") { chapters = true }.accessibilityIdentifier("chapters")
            Button("导出全文", systemImage: "square.and.arrow.up") { exporting = true }
        }
    }

    private var footer: some View {
        HStack {
            Button("章纲与设定", systemImage: "book.closed") { chapters = true }
                .foregroundStyle(Color.ink)
            Spacer()
            if focused { Button("收起键盘", systemImage: "keyboard.chevron.compact.down") { focused = false }.labelStyle(.iconOnly) }
            Button(book.chapter.pending == nil ? "写作助手" : "审阅修改", systemImage: "sparkles") {
                focused = false
                assistant = true
            }
            .buttonStyle(.borderedProminent).accessibilityIdentifier("assistant")
        }.font(.subheadline.bold()).padding(.horizontal, 18).padding(.vertical, 9)
            .background(Color.sheet)
    }
}

struct Contents: View {
    @Binding var book: Book
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Form {
                Section("作品") {
                    TextField("作品名称", text: $book.title)
                    TextField("人物、关系、世界观…", text: $book.notes, axis: .vertical).lineLimit(3...8)
                }
                Section("当前章纲") {
                    TextField("写下本章要发生的事…", text: $book.chapter.outline, axis: .vertical).lineLimit(3...8)
                }
                Section("目录（\(book.chapters.count) 章）") {
                    Button("新建章节", systemImage: "plus") { book.addChapter(); dismiss() }
                    ForEach(book.chapters) { chapter in
                        Button {
                            book.select(chapter.id)
                            dismiss()
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(chapter.title).foregroundStyle(Color.ink)
                                    Text("\(chapter.text.count) 字").font(.caption).foregroundStyle(.secondary).monospacedDigit()
                                }
                                Spacer()
                                if chapter.pending != nil { Text("待审阅").font(.caption).foregroundStyle(Color.seal) }
                                if book.chapter.id == chapter.id { Image(systemName: "checkmark").foregroundStyle(Color.seal) }
                            }
                        }
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            if book.chapters.count > 1 {
                                Button("删除", role: .destructive) {
                                    book.removeChapter(chapter.id)
                                }
                            }
                        }
                    }
                }
            }.scrollContentBackground(.hidden).background(Color.paper)
                .navigationTitle("章纲与设定").navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("完成") { dismiss() } }
        }
    }
}

struct PrivacyView: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Form {
                Section("端侧生成") {
                    Text(DeviceWriter.limitation ?? "中文系统模型可用，生成在本机完成。")
                    Text("设备不支持生成时，仍可整理排版、提取章纲和检查正文。")
                }
                Section("隐私政策") {
                    Text("Novel Copilot 无需账号。作品、设定和修改稿保存在本机应用目录中，可能随系统备份。开发者不收集、出售或跟踪你的数据。")
                    Text("生成时，指令、书名、人物设定、章纲和部分前文仅由本机 Apple 系统模型处理。不会发送给开发者或其他模型服务。")
                    Text("主动导出时，只有作品名、章节标题和正文会写入你选择的位置。请留意文件提供商的同步设置。")
                    Text("从书架的更多菜单可删除本机作品，已导出的副本或系统备份需另行管理。卸载前请先导出重要作品。")
                }
                Section("旧版作品") { Text("本版不会连接旧服务器。可将旧稿保存为 UTF-8 文本后，从书架导入。") }
            }.navigationTitle("隐私与设备").navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("完成") { dismiss() } }
        }
    }
}
