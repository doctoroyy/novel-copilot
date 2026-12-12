import SwiftUI
import Security
import UniformTypeIdentifiers

enum Theme {
    static let canvas = Color.adaptive(0xF5F5F7, 0x0D0E12)
    static let surface = Color.adaptive(0xFFFFFF, 0x181920)
    static let surfaceMuted = Color.adaptive(0xEDEDF2, 0x22242E)
    static let border = Color.adaptive(0xE5E7EB, 0x2B2D3A)
    static let primaryText = Color.adaptive(0x111827, 0xF3F4F6)
    static let secondaryText = Color.adaptive(0x6B7280, 0x9CA3AF)

    static let accent = Color.adaptive(0x5B5CE6, 0x7C7EFF)
    static let accentSoft = Color.adaptive(0xEEF0FF, 0x232449)

    static let jade = Color.adaptive(0x0D9488, 0x2DD4BF)
    static let jadeSoft = Color.adaptive(0xE6FAF7, 0x133534)

    static let coral = Color.adaptive(0xE11D48, 0xFB7185)
    static let coralSoft = Color.adaptive(0xFFEAF0, 0x3C1C27)

    static let amber = Color.adaptive(0xD97706, 0xFBBF24)
    static let amberSoft = Color.adaptive(0xFEF3DC, 0x382B16)
}

extension Color {
    static func adaptive(_ light: Int, _ dark: Int) -> Color {
        Color(uiColor: UIColor { style in
            let rgb = style.userInterfaceStyle == .dark ? dark : light
            return UIColor(
                red: CGFloat(rgb >> 16) / 255,
                green: CGFloat((rgb >> 8) & 255) / 255,
                blue: CGFloat(rgb & 255) / 255,
                alpha: 1
            )
        })
    }
}

struct URLSessionTransport: HTTPTransport {
    func send(_ request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        return (data, status)
    }
}

enum KeychainStore {
    private static let service = "com.xiaoyu.novelcopilot.apikeys"

    static func load(account: String) -> String {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data,
              let value = String(data: data, encoding: .utf8) else {
            return ""
        }
        return value
    }

    static func save(_ value: String, account: String) {
        let base: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(base as CFDictionary)
        guard !value.clean.isEmpty else { return }
        var item = base
        item[kSecValueData as String] = Data(value.clean.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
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
