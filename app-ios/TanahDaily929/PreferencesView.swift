import SwiftUI
import TanahFeatureState

struct PreferencesView: View {
    @ObservedObject var viewModel: ShellViewModel
    private let taamimModes = ["משולב", "תחתון", "עליון"]

    var body: some View {
        Form {
            Section("קריאה") {
                Button {
                    viewModel.activate(route: .bookmarks)
                } label: {
                    Label("סימניות", systemImage: "bookmark")
                }
                .accessibilityIdentifier("PreferencesBookmarks")
                Picker("פרק לפתיחה", selection: preference(\.perekToLoad)) {
                    Text("הפרק היומי").tag(PerekToLoadPreference.todays)
                    Text("הפרק האחרון שנלמד").tag(PerekToLoadPreference.lastLearnt)
                }
                Toggle("מסורה על הפרק", isOn: preference(\.masoraMenuEnabled))
                    .accessibilityIdentifier("MasoraMenuEnabled")
                Picker("מנהג הפטרה", selection: preference(\.haftaraCustom)) {
                    Text("כל המנהגים").tag("all")
                    Text("ספרדים").tag("sefaradi")
                    Text("אשכנזים").tag("ashkenazi")
                    Text("תימנים").tag("temani")
                }
                Picker("טעמים", selection: preference(\.taamimMode)) {
                    ForEach(taamimModes.indices, id: \.self) { mode in
                        Text(taamimModes[mode]).tag(mode)
                    }
                }
                .accessibilityValue(taamimModes[viewModel.preferencesSnapshot.taamimMode])
                .accessibilityIdentifier("TaamimModePicker")
                Toggle("מיסוך שמות קודש", isOn: preference(\.divineNameMaskingEnabled))
                    .accessibilityIdentifier("DivineNameMaskingEnabled")
            }
            Section("תצוגה") {
                slider("גודל גופן", \.fontFactor, in: 0.5...2, step: 0.05, multiplier: 100, suffix: "%")
                slider("גודל גופן פסוקים", \.pasukFontPercent, in: 50...200, step: 1, suffix: "%")
                slider("גודל גופן מאמרים", \.articleFontPercent, in: 50...200, step: 1, suffix: "%")
                slider("ריווח אותיות", \.readingLetterSpacing, in: 0...2, step: 0.05)
            }
            Section("קריינות") {
                Toggle("הפעלת קריינות", isOn: preference(\.qriynotEnabled))
                    .accessibilityIdentifier("QriynotEnabled")
                slider("מהירות קריינות", \.recitationSpeed, in: 0.5...2, step: 0.05, identifier: "RecitationSpeed")
                Toggle("גלילה אוטומטית", isOn: preference(\.recitationAutoScroll))
                    .accessibilityIdentifier("RecitationAutoScroll")
                slider(
                    "עוצמת קריינות", \.recitationVolume, in: 0...1, step: 0.05,
                    multiplier: 100, suffix: "%", identifier: "RecitationVolume"
                )
                versePauseControl
            }
        }
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityIdentifier("PreferencesForm")
    }

    private var versePauseControl: some View {
        let pause = preference(\.recitationVersePauseMs)
        let useOriginal = Binding(
            get: { pause.wrappedValue < 0 },
            set: { pause.wrappedValue = $0 ? -1 : 0 }
        )
        return VStack(alignment: .leading) {
            Toggle("הפסקות לפי ההקלטה", isOn: useOriginal)
                .accessibilityIdentifier("RecitationOriginalVersePause")
            if !useOriginal.wrappedValue {
                let seconds = (Double(pause.wrappedValue) / 1000).formatted(.number.precision(.fractionLength(0...3)))
                Stepper(value: pause, in: 0...5000, step: 100) {
                    Text("הפסקה בין פסוקים: \(seconds) שניות")
                }
                .accessibilityIdentifier("RecitationVersePauseMs")
            }
        }
    }

    private func preference<Value>(_ key: WritableKeyPath<ShellPreferenceSnapshot, Value>) -> Binding<Value> {
        Binding(
            get: { viewModel.preferencesSnapshot[keyPath: key] },
            set: { value in viewModel.updatePreferences { $0[keyPath: key] = value } }
        )
    }

    private func slider(
        _ label: String,
        _ key: WritableKeyPath<ShellPreferenceSnapshot, Double>,
        in range: ClosedRange<Double>,
        step: Double,
        multiplier: Double = 1,
        suffix: String = "",
        identifier: String? = nil
    ) -> some View {
        let value = preference(key)
        let display = (value.wrappedValue * multiplier).formatted(.number.precision(.fractionLength(0...2))) + suffix
        return VStack(alignment: .leading) {
            Text("\(label): \(display)")
            if let identifier {
                Slider(value: value, in: range, step: step) { Text(label) }
                    .accessibilityValue(display)
                    .accessibilityIdentifier(identifier)
            } else {
                Slider(value: value, in: range, step: step) { Text(label) }
                    .accessibilityValue(display)
            }
        }
    }
}
