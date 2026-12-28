import SwiftUI
import TanahFeatureState
import UIKit

struct ScriptureSharePayload: Identifiable {
    let id = UUID()
    let text: String
}

struct ReaderScriptureContent {
    let source: String
    let perekID: Int
    let pesukim: [PerekPasuk]
    let preferences: ShellPreferenceSnapshot

    func sharePayload(_ selected: Set<Int>) -> ScriptureSharePayload? {
        ScriptureShare.sharedText(
            source: source, perekID: perekID, pesukim: pesukim, selected: selected, preferences: preferences
        ).map(ScriptureSharePayload.init(text:))
    }

    func copy(_ selected: Set<Int>) {
        guard
            let text = ScriptureShare.copyText(
                source: source, perekID: perekID, pesukim: pesukim, selected: selected, preferences: preferences)
        else { return }
        UIPasteboard.general.string = text
        UIAccessibility.post(notification: .announcement, argument: "הפסוקים הועתקו")
    }
}

struct ReaderSelectionBar: View {
    let selected: Set<Int>
    let content: ReaderScriptureContent
    let share: (ScriptureSharePayload?) -> Void
    let clear: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            button("ביטול בחירה", systemImage: "xmark", identifier: "ReaderSelectionClear", action: clear)
            Spacer()
            button("העתקה", systemImage: "doc.on.doc", identifier: "ReaderSelectionCopy") {
                content.copy(selected)
            }
            button("שיתוף", systemImage: "square.and.arrow.up", identifier: "ReaderSelectionShare") {
                share(content.sharePayload(selected))
            }
        }
        .padding(.horizontal, 12)
        .background(HomeColors.background)
        .tint(HomeColors.readerControlTint)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("ReaderSelectionBar")
    }

    private func button(
        _ label: String, systemImage: String, identifier: String, action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .hoverEffect(.highlight)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
}

struct ReaderPerekShareButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "square.and.arrow.up")
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .padding(.vertical, -8)
        .hoverEffect(.highlight)
        .accessibilityLabel("שיתוף הפרק")
        .accessibilityIdentifier("ReaderPerekShare")
    }
}

struct PlayPasukAccessibilityAction: ViewModifier {
    let enabled: Bool
    let action: () -> Void

    func body(content: Content) -> some View {
        if enabled {
            content.accessibilityAction(named: Text("נגן פסוק"), action)
        } else {
            content
        }
    }
}

struct ScriptureShareSheet: UIViewControllerRepresentable {
    let text: String

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [text], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
