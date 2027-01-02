import SwiftUI
import TanahFeatureState

extension TiqqunReaderView {
    func holdPlace() {
        guard let metrics = tracker.rowMetrics, metrics.rowHeight > 0 else {
            heldPlace = nil
            return
        }
        heldPlace = TiqqunRowContinuity.capture(
            metrics: metrics, columnIndex: tracker.columnIndex, rowCount: TorahScrollLayout.rowsPerColumn)
    }

    private func holdPlace(columnNumber: Int, rowIndex: Int) {
        guard let columns, let columnIndex = columns.firstIndex(where: { $0.number == columnNumber }),
            let metrics = tracker.rowMetrics, metrics.rowHeight > 0
        else {
            heldPlace = nil
            return
        }
        heldPlace = TiqqunRowContinuity.at(metrics: metrics, columnIndex: columnIndex, rowIndex: rowIndex)
    }

    func pressRow(columnNumber: Int, rowIndex: Int) {
        switch display {
        case .scroll:
            peekedRow = TiqqunPeekedRow.toggled(current: peekedRow, columnNumber: columnNumber, rowIndex: rowIndex)
        case .pointed:
            holdPlace(columnNumber: columnNumber, rowIndex: rowIndex)
            peekedRow = nil
            display = .scroll
        case .both:
            return
        }
    }
}
