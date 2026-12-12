import SwiftUI

@main
struct NovelCopilotApp: App {
    @State private var workspace = WorkspaceState()

    var body: some Scene {
        WindowGroup {
            RootView(workspace: workspace)
                .tint(Theme.accent)
        }
    }
}

struct RootView: View {
    @Bindable var workspace: WorkspaceState
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack(alignment: .top) {
            TabView(selection: $workspace.activeTab) {
                AgentChatView(workspace: workspace)
                    .tabItem { Label("Agent", systemImage: "sparkles") }
                    .tag(MainTab.agent)

                WriterView(workspace: workspace)
                    .tabItem { Label("写作", systemImage: "doc.text") }
                    .tag(MainTab.writer)

                CodexView(workspace: workspace)
                    .tabItem { Label("设定集", systemImage: "books.vertical") }
                    .tag(MainTab.codex)
            }

            if let toast = workspace.toastMessage {
                Text(toast)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(Color.black.opacity(0.84), in: Capsule())
                    .padding(.top, 58)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .zIndex(10)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: workspace.toastMessage)
        .sheet(isPresented: $workspace.showModelSettings) {
            ModelSettingsView(workspace: workspace)
        }
        .sheet(isPresented: $workspace.showBookshelf) {
            BookshelfSheet(workspace: workspace)
        }
        .onChange(of: scenePhase) {
            if scenePhase != .active { workspace.flushSave() }
        }
        .alert("提示", isPresented: .init(
            get: { workspace.bannerError != nil },
            set: { if !$0 { workspace.bannerError = nil } }
        )) {
            Button("知道了") {}
        } message: {
            Text(workspace.bannerError ?? "")
        }
    }
}

struct TopWorkspaceToolbar: ToolbarContent {
    let workspace: WorkspaceState

    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button {
                workspace.showBookshelf = true
            } label: {
                HStack(spacing: 6) {
                    Text(workspace.currentProject.title)
                        .font(.headline)
                        .foregroundStyle(Theme.primaryText)
                        .lineLimit(1)
                    Image(systemName: "chevron.down")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.secondaryText)
                }
            }
            .accessibilityIdentifier("bookshelfButton")
        }

        ToolbarItem(placement: .topBarTrailing) {
            Button {
                workspace.showModelSettings = true
            } label: {
                HStack(spacing: 6) {
                    Circle()
                        .fill(workspace.isModelReady ? Theme.jade : Theme.amber)
                        .frame(width: 7, height: 7)
                    Text(workspace.modelBadgeTitle)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.primaryText)
                        .lineLimit(1)
                }
            }
            .accessibilityIdentifier("modelSettingsButton")
        }
    }
}
