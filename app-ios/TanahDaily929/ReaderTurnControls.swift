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
    let isBookmarked: Bool
    let toggleBookmark: () -> Void
    let companionAction: (() -> Void)?
    let reduceMotion: Bool
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        HStack(spacing: readerKind == .calendar ? 8 : 14) {
            turnButton(
                title: previousUnitTitle,
                automationID: readerKind == .calendar ? "ReaderPreviousPerek" : "ReaderPreviousUnit",
                keyboardShortcut: .rightArrow,
                enabled: selectedUnitID != firstUnitID
            ) {
                turnController.turnBackward(animated: !reduceMotion)
            }
            if let companionAction {
                companionButton(action: companionAction)
            }
            if readerKind == .calendar {
                bookmarkButton
            }
            turnButton(
                title: nextUnitTitle,
                automationID: readerKind == .calendar ? "ReaderNextPerek" : "ReaderNextUnit",
                keyboardShortcut: .leftArrow,
                enabled: selectedUnitID != lastUnitID
            ) {
                turnController.turnForward(animated: !reduceMotion)
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 10)
        .background(HomeColors.background)
    }

    private var previousUnitTitle: String {
        switch readerKind {
        case .calendar: return "הפרק הקודם"
        case .parasha: return "הפרשה הקודמת"
        case .masora: return "היחידה הקודמת"
        case .moed: return "המועד הקודם"
        }
    }

    private var nextUnitTitle: String {
        switch readerKind {
        case .calendar: return "הפרק הבא"
        case .parasha: return "הפרשה הבאה"
        case .masora: return "היחידה הבאה"
        case .moed: return "המועד הבא"
        }
    }

    private func companionButton(action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label("לימוד נלווה", systemImage: "text.book.closed")
                .labelStyle(.iconOnly)
                .font(.body.weight(.semibold))
                .foregroundStyle(HomeColors.readerControlTint)
                .frame(width: 44, height: 44)
                .background(HomeColors.blue.opacity(0.12), in: Circle())
        }
        .buttonStyle(ReaderTurnButtonStyle())
        .hoverEffect(.highlight)
        .accessibilityLabel("לימוד נלווה")
        .accessibilityIdentifier("ReaderCompanionOpen")
    }

    private var bookmarkButton: some View {
        Button(action: toggleBookmark) {
            Image(systemName: isBookmarked ? "bookmark.fill" : "bookmark")
                .font(.body.weight(.semibold))
                .foregroundStyle(HomeColors.readerControlTint)
                .frame(width: 44, height: 44)
                .background(HomeColors.blue.opacity(0.12), in: Circle())
        }
        .buttonStyle(ReaderTurnButtonStyle())
        .hoverEffect(.highlight)
        .accessibilityLabel(isBookmarked ? "הסרת סימניה" : "שמירת סימניה")
        .accessibilityValue(isBookmarked ? "מסומן" : "לא מסומן")
        .accessibilityIdentifier("ReaderBookmarkToggle")
    }

    private func turnButton(
        title: String,
        automationID: String,
        keyboardShortcut: KeyEquivalent,
        enabled: Bool,
        action: @escaping () -> Void
    ) -> some View {
        let systemImage =
            keyboardShortcut.character == KeyEquivalent.rightArrow.character
            ? "chevron.right" : "chevron.left"
        return Button(action: action) {
            Label {
                Text(title).font(AppTypography.font(.body, weight: .semibold))
            } icon: {
                Image(systemName: systemImage).font(.body.weight(.semibold))
            }
            .labelStyle(ReaderTurnLabelStyle(iconOnly: dynamicTypeSize.isAccessibilitySize))
            .foregroundStyle(enabled ? HomeColors.readerControlTint : HomeColors.primaryText.opacity(0.72))
            .frame(maxWidth: .infinity)
            .frame(minHeight: 44)
            .background(HomeColors.blue.opacity(enabled ? 0.14 : 0.07), in: Capsule())
        }
        .buttonStyle(ReaderTurnButtonStyle())
        .hoverEffect(.highlight)
        .keyboardShortcut(keyboardShortcut, modifiers: [])
        .disabled(!enabled)
        .accessibilityLabel(title)
        .accessibilityIdentifier(automationID)
    }
}

private struct ReaderTurnLabelStyle: LabelStyle {
    let iconOnly: Bool

    @ViewBuilder
    func makeBody(configuration: Configuration) -> some View {
        if iconOnly {
            configuration.icon
        } else {
            Label(configuration)
                .labelStyle(.titleAndIcon)
        }
    }
}

private struct ReaderTurnButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.62 : 1)
    }
}

enum ReaderMotionUITestOverride {
    static var isEnabled: Bool {
        #if DEBUG
        ProcessInfo.processInfo.environment["TANAH_UI_TEST_REDUCE_MOTION"] == "1"
        #else
        false
        #endif
    }
}
