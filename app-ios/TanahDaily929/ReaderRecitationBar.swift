import SwiftUI
import TanahFeatureState

struct ReaderRecitationBar: View {
    @ObservedObject var controller: ReaderRecitationController
    let perekID: Int
    let selectedPesukim: Set<Int>
    let isSelecting: Bool
    let toggleSelection: () -> Void
    let setSpeed: (Double) -> Void

    init(viewModel: ShellViewModel, perekID: Int, selection: ReaderRecitationSelection) {
        controller = viewModel.recitation
        self.perekID = perekID
        selectedPesukim = selection.pesukim ?? []
        isSelecting = selection.pesukim != nil
        toggleSelection = { selection.toggle(recitation: viewModel.recitation) }
        setSpeed = { speed in viewModel.updatePreferences { $0.recitationSpeed = speed } }
    }

    private var isControllingPlayback: Bool {
        guard let activePerekID = controller.activePerekID else { return false }
        if isSelecting {
            if controller.state == .playing {
                return activePerekID == perekID || controller.mode?.isPreview == false
            }
            return activePerekID == perekID && controller.mode == .selection(selectedPesukim)
        }
        return controller.mode?.isPreview != true || activePerekID != perekID
    }

    private var playPauseDisabled: Bool {
        isSelecting && selectedPesukim.isEmpty && !(controller.state == .playing && isControllingPlayback)
    }

    private var playLabel: String {
        if isControllingPlayback && controller.state == .playing { return "השהיה" }
        if isControllingPlayback && controller.state == .paused { return "המשך" }
        return "נגן"
    }

    private var speedLabel: String {
        "×" + controller.speed.formatted(.number.precision(.fractionLength(0...2)))
    }

    private var status: String {
        if let hint = controller.hint { return hint }
        if controller.state == .loading { return "טוען הקלטה" }
        guard let perek = controller.activePerekID else {
            return isSelecting ? "פסוקים שנבחרו: \(selectedPesukim.count)" : "קריינות"
        }
        let state = controller.state == .paused ? "מושהה" : "מתנגן"
        let source = "פרק \(HebrewNumerals.letters(for: perek))"
        if let pasuk = controller.activePasukNumber {
            return "\(state): \(source), פסוק \(HebrewNumerals.letters(for: pasuk))"
        }
        return "\(state): \(source)"
    }

    var body: some View {
        VStack(spacing: 0) {
            Text(status)
                .font(AppTypography.font(.footnote))
                .foregroundStyle(HomeColors.primaryText)
                .multilineTextAlignment(.center)
                .accessibilityIdentifier("ReaderRecitationStatus")
            HStack(spacing: 8) {
                if controller.state == .loading {
                    ProgressView()
                        .accessibilityLabel("טוען הקלטה")
                        .frame(minWidth: 44, minHeight: 44)
                } else {
                    Button(action: playPause) {
                        Image(systemName: playLabel == "השהיה" ? "pause.fill" : "play.fill")
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .disabled(playPauseDisabled)
                    .accessibilityLabel(playLabel)
                    .accessibilityIdentifier("ReaderRecitationPlayPause")
                }
                Button(action: controller.stop) {
                    Image(systemName: "stop.fill")
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .disabled(controller.state == .idle)
                .accessibilityLabel("עצירה")
                .accessibilityIdentifier("ReaderRecitationStop")
                speedMenu
                Button(action: toggleSelection) {
                    Image(systemName: isSelecting ? "checkmark.circle.fill" : "checkmark.circle")
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(isSelecting ? "סיום בחירת פסוקים" : "בחירת פסוקים")
                .accessibilityIdentifier("ReaderRecitationSelection")
            }
        }
        .tint(HomeColors.readerControlTint)
        .padding(.top, 4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("ReaderRecitationBar")
    }

    private var speedMenu: some View {
        Menu {
            ForEach([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2], id: \.self) { speed in
                Button {
                    setSpeed(speed)
                } label: {
                    Text("×" + speed.formatted(.number.precision(.fractionLength(0...2))))
                }
                .accessibilityIdentifier("ReaderRecitationSpeed-\(speed)")
            }
        } label: {
            Text(speedLabel)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("מהירות קריינות")
        .accessibilityValue(speedLabel)
        .accessibilityIdentifier("ReaderRecitationSpeed")
    }

    private func playPause() {
        guard !playPauseDisabled else { return }
        if isControllingPlayback {
            if controller.state == .playing {
                controller.pause()
            } else if controller.state == .paused {
                controller.resume()
            }
        } else if isSelecting {
            controller.start(perekID: perekID, mode: .selection(selectedPesukim))
        } else {
            controller.startChapterFromPreview(perekID: perekID)
        }
    }
}
