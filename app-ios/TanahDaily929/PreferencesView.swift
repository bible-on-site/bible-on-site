import SwiftUI
import TanahFeatureState

struct PreferencesView: View {
    @ObservedObject var viewModel: ShellViewModel
    private let taamimModes = ["משולב", "תחתון", "עליון"]

    var body: some View {
        Form {
            Section("קריאה") {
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
        }
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityIdentifier("PreferencesForm")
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
        suffix: String = ""
    ) -> some View {
        let value = preference(key)
        let display = (value.wrappedValue * multiplier).formatted(.number.precision(.fractionLength(0...2))) + suffix
        return VStack(alignment: .leading) {
            Text("\(label): \(display)")
            Slider(value: value, in: range, step: step) { Text(label) }
                .accessibilityValue(display)
        }
    }
}
