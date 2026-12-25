import SwiftUI
import TanahFeatureState
import TanahFlipBook

/// Shared bottom turn controls for perek and division readers. The identifiers
/// keep the calendar reader's existing UI-test contract while division readers
/// use unit-scoped names.

struct ReaderTurnControls: View {
    let readerKind: ReaderKind
    let selectedUnitID: Int
    let firstUnitID: Int?
    let lastUnitID: Int?
    let turnController: FlipBookTurnController
    let companionAction: (() -> Void)?

    var body: some View {
        HStack(spacing: 14) {
            turnButton(
                title: previousUnitTitle,
                automationID: readerKind == .calendar ? "ReaderPreviousPerek" : "ReaderPreviousUnit",
                keyboardShortcut: .rightArrow,
                enabled: selectedUnitID != firstUnitID
            ) {
                turnController.turnBackward()
            }
            if let companionAction {
                companionButton(action: companionAction)
            }
            turnButton(
                title: nextUnitTitle,
                automationID: readerKind == .calendar ? "ReaderNextPerek" : "ReaderNextUnit",
                keyboardShortcut: .leftArrow,
                enabled: selectedUnitID != lastUnitID
            ) {
                turnController.turnForward()
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 10)
        .background(HomeColors.background)
    }

    private var previousUnitTitle: String {
        readerKind == .calendar ? "הפרק הקודם" : "הפרשה הקודמת"
    }

    private var nextUnitTitle: String {
        readerKind == .calendar ? "הפרק הבא" : "הפרשה הבאה"
    }

    private func companionButton(action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label("לימוד נלווה", systemImage: "text.book.closed")
                .labelStyle(.iconOnly)
                .font(.body.weight(.semibold))
                .foregroundStyle(HomeColors.blue)
                .frame(width: 44, height: 44)
                .background(HomeColors.blue.opacity(0.12), in: Circle())
        }
        .buttonStyle(ReaderTurnButtonStyle())
        .hoverEffect(.highlight)
        .accessibilityLabel("לימוד נלווה")
        .accessibilityIdentifier("ReaderCompanionOpen")
    }

    private func turnButton(
        title: String,
        automationID: String,
        keyboardShortcut: KeyEquivalent,
        enabled: Bool,
        action: @escaping () -> Void
    ) -> some View {
        let systemImage = keyboardShortcut == .rightArrow ? "chevron.right" : "chevron.left"
        return Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.body.weight(.semibold))
                .foregroundStyle(enabled ? HomeColors.blue : HomeColors.primaryText.opacity(0.42))
                .frame(maxWidth: .infinity)
                .frame(minHeight: 44)
                .background(HomeColors.blue.opacity(enabled ? 0.14 : 0.07), in: Capsule())
        }
        .buttonStyle(ReaderTurnButtonStyle())
        .hoverEffect(.highlight)
        .keyboardShortcut(keyboardShortcut, modifiers: [])
        .disabled(!enabled)
        .accessibilityIdentifier(automationID)
    }
}

private struct ReaderTurnButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.62 : 1)
    }
}
