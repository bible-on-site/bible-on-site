import Foundation

/// Typed platform key/value storage edge used by feature preference services.
/// `nil` means the key is absent or stored under another type; feature code
/// owns defaults and range normalization.
public protocol KeyValuePreferenceStoring: Sendable {
    func integerIfPresent(forKey key: String) -> Int?
    func boolIfPresent(forKey key: String) -> Bool?
    func stringIfPresent(forKey key: String) -> String?
    func doubleIfPresent(forKey key: String) -> Double?
    func setInteger(_ value: Int?, forKey key: String)
    func setBool(_ value: Bool?, forKey key: String)
    func setString(_ value: String?, forKey key: String)
    func setDouble(_ value: Double?, forKey key: String)
}

/// UserDefaults is thread-safe at the platform edge. The wrapper is immutable
/// after initialization, so concurrent feature actors can share it safely.
public final class UserDefaultsPreferenceStore: KeyValuePreferenceStoring, @unchecked Sendable {
    private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public func integerIfPresent(forKey key: String) -> Int? {
        guard let value = defaults.object(forKey: key) as? NSNumber else {
            return nil
        }
        return value.intValue
    }

    public func boolIfPresent(forKey key: String) -> Bool? {
        guard let value = defaults.object(forKey: key) as? NSNumber else {
            return nil
        }
        let objectType = String(cString: value.objCType)
        guard objectType == "c" || objectType == "B" else {
            return nil
        }
        return value.boolValue
    }

    public func stringIfPresent(forKey key: String) -> String? {
        defaults.object(forKey: key) as? String
    }

    public func doubleIfPresent(forKey key: String) -> Double? {
        guard boolIfPresent(forKey: key) == nil else { return nil }
        return (defaults.object(forKey: key) as? NSNumber)?.doubleValue
    }

    public func setString(_ value: String?, forKey key: String) {
        defaults.set(value, forKey: key)
    }

    public func setDouble(_ value: Double?, forKey key: String) {
        defaults.set(value, forKey: key)
    }

    public func setInteger(_ value: Int?, forKey key: String) {
        if let value {
            defaults.set(value, forKey: key)
        } else {
            defaults.removeObject(forKey: key)
        }
    }

    public func setBool(_ value: Bool?, forKey key: String) {
        if let value {
            defaults.set(value, forKey: key)
        } else {
            defaults.removeObject(forKey: key)
        }
    }
}
