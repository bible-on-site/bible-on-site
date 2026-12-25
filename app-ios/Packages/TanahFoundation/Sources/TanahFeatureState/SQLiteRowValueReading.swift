import Foundation
import TanahPlatform

func sqliteIntegerValue(_ value: SQLiteValue?) -> Int? {
    switch value {
    case .integer(let value):
        return Int(value)
    case .double(let value):
        return Int(value)
    case .text(let value):
        return Int(value)
    default:
        return nil
    }
}

func sqliteStringValue(_ value: SQLiteValue?) -> String? {
    switch value {
    case .text(let value):
        return value
    case .integer(let value):
        return String(value)
    case .double(let value):
        return String(value)
    default:
        return nil
    }
}
