// Squire's Voice Memos helper: the owner picks Apple's Voice Memos recordings
// folder once in a Squire window, and from then on each new recording there is
// copied into the owner's Voice notes folder, where Squire's voice-notes job
// turns it into text on this Mac. The recordings are only read: none is ever
// changed, moved or removed.
//
//     squire-voice-memos pick <state folder>
//         one Squire window (the Mac's own folder picker) asking for the Voice
//         Memos recordings folder. On Choose, the access the Mac gives for the
//         folder is kept as a read-only bookmark in the state folder, with
//         picked.json naming the folder, when it was picked and the look-back
//         (since); exit 0. Closed or cancelled: nothing kept, exit 1.
//
//     squire-voice-memos copy <state folder> <Voice notes folder>
//         one pass: every recording in the picked folder not yet copied, and
//         changed no more than a day before the pick, copied into Voice notes
//         under its own name (or the next free one), each once; a recording
//         still being written waits for the next pass. A file already in Voice
//         notes is never written over. Each copy is kept in seen.json as soon
//         as it is whole, so a pass stopped part way never copies a recording
//         twice; when the state folder cannot keep that record, nothing is
//         copied. Exit 0 when the folder was read, 3 when no folder has been
//         picked, 4 when the access the Mac gave is gone (the owner picks the
//         folder again) or the record of what was copied cannot be kept.
//
//     Any other use: exit 64.
//
// The state folder holds bookmark (the access), picked.json, status.json (the
// last pass: "on", "none" or "lost", the reason in plain words, when, and for
// a read the folder, the names copied and how many wait), seen.json (what was
// copied, by name with its size and change time) and copy.lock (so two passes
// never overlap). Squire builds this helper on the owner's Mac from this
// source (core/lib/speech.py), as an app of its own with one stable identity,
// and never grants anything to Python.
import AppKit
import Foundation

let recordingsPath = "Library/Group Containers/group.com.apple.VoiceMemos.shared/Recordings"
let audio: Set<String> = ["m4a", "qta", "caf", "wav", "aac", "mp3", "aif", "aiff", "aifc"]
// A recording whose file changed in the last few seconds is still being written.
let settleSeconds: TimeInterval = 5
// Recordings changed up to a day before the pick are taken; older ones are left.
let lookBack: TimeInterval = 86400
// The most names tried beside a recording's own in Voice notes.
let mostNames = 1000

func tell(_ line: String) {
    FileHandle.standardError.write((line + "\n").data(using: .utf8)!)
}

func now() -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f.string(from: Date())
}

// The state folder, made for the owner alone when it is not there yet.
func makeState(_ state: URL) {
    try? FileManager.default.createDirectory(at: state, withIntermediateDirectories: true,
                                             attributes: [.posixPermissions: 0o700])
}

// True when anything is at the path, a link that leads nowhere included.
func taken(_ url: URL) -> Bool {
    var info = stat()
    return lstat(url.path, &info) == 0
}

// Writes a JSON object whole, through a hidden file beside it; true once kept.
@discardableResult
func keep(_ object: [String: Any], _ url: URL) -> Bool {
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys])
    else { return false }
    let temp = url.deletingLastPathComponent().appendingPathComponent("." + url.lastPathComponent + ".tmp")
    do {
        try (data + Data("\n".utf8)).write(to: temp)
        if rename(temp.path, url.path) != 0 {
            try? FileManager.default.removeItem(at: temp)
            tell("could not keep \(url.lastPathComponent)")
            return false
        }
        return true
    } catch {
        tell("could not keep \(url.lastPathComponent): \(error.localizedDescription)")
        return false
    }
}

func readJSON(_ url: URL) -> [String: Any] {
    guard let data = try? Data(contentsOf: url),
          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
    return object
}

func status(_ state: URL, _ word: String, _ reason: String, _ extra: [String: Any] = [:]) {
    var object: [String: Any] = ["state": word, "reason": reason, "at": now()]
    for (k, v) in extra { object[k] = v }
    keep(object, state.appendingPathComponent("status.json"))
}

// The folder to read: the one picked, or its Recordings folder when the owner
// picked Voice Memos' own folder above it.
func recordingsIn(_ picked: URL) -> URL {
    let inner = picked.appendingPathComponent("Recordings", isDirectory: true)
    var isDir: ObjCBool = false
    if FileManager.default.fileExists(atPath: inner.path, isDirectory: &isDir), isDir.boolValue { return inner }
    return picked
}

@main
struct VoiceMemos {
    static func main() {
        let args = CommandLine.arguments
        if args.count == 3 && args[1] == "pick" {
            exit(pick(URL(fileURLWithPath: args[2], isDirectory: true)))
        }
        if args.count == 4 && args[1] == "copy" {
            exit(copy(URL(fileURLWithPath: args[2], isDirectory: true), URL(fileURLWithPath: args[3], isDirectory: true)))
        }
        tell("Use: squire-voice-memos pick <state folder> | copy <state folder> <Voice notes folder>")
        exit(64)
    }
}

func pick(_ state: URL) -> Int32 {
    makeState(state)
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    app.activate(ignoringOtherApps: true)
    let panel = NSOpenPanel()
    panel.title = "Squire: voice notes from Voice Memos"
    panel.message = "Squire turns your voice notes into text on this Mac. Choose the Voice Memos recordings folder "
        + "(Squire opens it here for you), then click Choose. You do this once. Squire only reads the folder: "
        + "your recordings are never changed, moved or sent anywhere."
    panel.prompt = "Choose"
    panel.canChooseFiles = false
    panel.canChooseDirectories = true
    panel.allowsMultipleSelection = false
    panel.canCreateDirectories = false
    let home = FileManager.default.homeDirectoryForCurrentUser
    let recordings = home.appendingPathComponent(recordingsPath, isDirectory: true)
    panel.directoryURL = FileManager.default.fileExists(atPath: recordings.path)
        ? recordings : recordings.deletingLastPathComponent()
    guard panel.runModal() == .OK, let picked = panel.url else {
        status(state, readJSON(state.appendingPathComponent("status.json"))["state"] as? String == "on" ? "on" : "none",
               "the folder window was closed without a folder chosen")
        return 1
    }
    do {
        let bookmark = try picked.bookmarkData(options: [.withSecurityScope, .securityScopeAllowOnlyReadAccess],
                                               includingResourceValuesForKeys: nil, relativeTo: nil)
        try bookmark.write(to: state.appendingPathComponent("bookmark"), options: .atomic)
    } catch {
        status(state, "lost", "the Mac did not let Squire keep its access to that folder (\(error.localizedDescription))")
        return 4
    }
    keep(["folder": picked.path, "at": now(), "since": Date().timeIntervalSince1970 - lookBack],
         state.appendingPathComponent("picked.json"))
    status(state, "on", "the folder was picked", ["folder": picked.path])
    print("picked \(picked.path)")
    return 0
}

// The look-back: picked.json's since; when picked.json is missing or holds
// none, a day before the bookmark was kept, so a lost record never means every
// recording ever made.
func lookBackFrom(_ state: URL) -> Double {
    if let since = readJSON(state.appendingPathComponent("picked.json"))["since"] as? Double { return since }
    let kept = try? FileManager.default.attributesOfItem(atPath: state.appendingPathComponent("bookmark").path)
    let when = (kept?[.modificationDate] as? Date) ?? Date()
    return when.timeIntervalSince1970 - lookBack
}

func copy(_ state: URL, _ notes: URL) -> Int32 {
    makeState(state)
    let lock = open(state.appendingPathComponent("copy.lock").path, O_CREAT | O_RDWR, 0o600)
    if lock < 0 {
        tell("Squire could not keep its lock in \(state.path); nothing was copied")
        return 0
    }
    defer { close(lock) }
    // Another pass holds the lock: it reads the folder, this one leaves it.
    if flock(lock, LOCK_EX | LOCK_NB) != 0 { return 0 }
    guard let bookmark = try? Data(contentsOf: state.appendingPathComponent("bookmark")) else {
        status(state, "none", "no Voice Memos folder has been picked yet")
        return 3
    }
    var stale = false
    let picked: URL
    do {
        picked = try URL(resolvingBookmarkData: bookmark, options: [.withSecurityScope, .withoutUI],
                         relativeTo: nil, bookmarkDataIsStale: &stale)
    } catch {
        status(state, "lost", "the Mac no longer gives Squire access to the Voice Memos folder "
               + "(\(error.localizedDescription)); pick the folder again")
        return 4
    }
    let access = picked.startAccessingSecurityScopedResource()
    defer { if access { picked.stopAccessingSecurityScopedResource() } }
    if stale, access, let fresh = try? picked.bookmarkData(options: [.withSecurityScope, .securityScopeAllowOnlyReadAccess],
                                                           includingResourceValuesForKeys: nil, relativeTo: nil) {
        try? fresh.write(to: state.appendingPathComponent("bookmark"), options: .atomic)
    }
    let folder = recordingsIn(picked)
    let keys: [URLResourceKey] = [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey]
    let entries: [URL]
    do {
        entries = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: keys,
                                                              options: [.skipsHiddenFiles])
    } catch {
        status(state, "lost", "Squire could not read the Voice Memos folder (\(error.localizedDescription)); "
               + "pick the folder again", ["folder": folder.path, "access": access])
        return 4
    }
    let since = lookBackFrom(state)
    let record = state.appendingPathComponent("seen.json")
    var seen = (readJSON(record)["files"] as? [String: String]) ?? [:]
    var copied: [String] = []
    var waiting = 0
    var problems: [String] = []
    // What was copied is kept as each copy is made, never only at the end, so a
    // pass stopped part way never copies a recording twice. Where the record
    // cannot be kept, nothing is copied: a copy not recorded would be made again.
    var kept = keep(["files": seen], record)
    let settled = Date().addingTimeInterval(-settleSeconds)
    for entry in entries.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
        if !kept { break }
        guard audio.contains(entry.pathExtension.lowercased()),
              let values = try? entry.resourceValues(forKeys: Set(keys)),
              values.isRegularFile == true, values.isSymbolicLink != true,
              let size = values.fileSize, let changed = values.contentModificationDate else { continue }
        let name = entry.lastPathComponent
        let key = "\(size)|\(Int(changed.timeIntervalSince1970))"
        if seen[name] == key {
            // Recorded by a pass stopped before its whole copy was put in place.
            let left = notes.appendingPathComponent(".squire-copy-" + name)
            var info = stat()
            if lstat(left.path, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG, Int(info.st_size) == size {
                do {
                    copied.append(try putInPlace(left, notes, name).lastPathComponent)
                } catch {
                    problems.append("\(name): \(error.localizedDescription)")
                }
            }
            continue
        }
        if changed.timeIntervalSince1970 < since { continue }
        if changed > settled { waiting += 1; continue }
        let before = seen[name]
        do {
            let target = try place(entry, notes, name) {
                seen[name] = key
                kept = keep(["files": seen], record)
                return kept
            }
            copied.append(target.lastPathComponent)
        } catch {
            if !kept { break }
            problems.append("\(name): \(error.localizedDescription)")
            if seen[name] != before {
                seen[name] = before
                kept = keep(["files": seen], record)
            }
        }
    }
    for name in copied { print("copied \(name)") }
    if !kept {
        status(state, "lost", "Squire could not keep its record of the recordings it copied in its own folder, "
               + "so it copied nothing more", ["folder": folder.path, "copied": copied])
        tell("Squire could not keep its record of what it copied in \(state.path); nothing more was copied")
        return 4
    }
    status(state, "on", problems.isEmpty ? "the Voice Memos folder was read" :
           "the Voice Memos folder was read; some recordings could not be copied",
           ["folder": folder.path, "listed": entries.count, "copied": copied, "waiting": waiting, "problems": problems])
    return 0
}

struct Unrecorded: Error {}

// One recording copied into Voice notes: first to a hidden file there; once
// that copy is whole, record keeps it in seen.json (when it cannot, the hidden
// file goes and nothing is copied), and then it is put in place. Returns where
// it went.
func place(_ entry: URL, _ notes: URL, _ name: String, _ record: () -> Bool) throws -> URL {
    try FileManager.default.createDirectory(at: notes, withIntermediateDirectories: true)
    let temp = notes.appendingPathComponent(".squire-copy-" + name)
    try? FileManager.default.removeItem(at: temp)
    do {
        try FileManager.default.copyItem(at: entry, to: temp)
    } catch {
        try? FileManager.default.removeItem(at: temp)
        throw error
    }
    guard record() else {
        try? FileManager.default.removeItem(at: temp)
        throw Unrecorded()
    }
    return try putInPlace(temp, notes, name)
}

// A whole copy moved from its hidden file to its own name, or the next free
// one, only where nothing is yet, so a file already in Voice notes is never
// written over. Returns where it went.
func putInPlace(_ temp: URL, _ notes: URL, _ name: String) throws -> URL {
    for n in 1...mostNames {
        let target = nameFor(notes, name, n)
        if taken(target) { continue }
        if renamex_np(temp.path, target.path, UInt32(RENAME_EXCL)) == 0 { return target }
        let why = errno
        if why == EEXIST { continue }
        try? FileManager.default.removeItem(at: temp)
        throw NSError(domain: NSPOSIXErrorDomain, code: Int(why))
    }
    try? FileManager.default.removeItem(at: temp)
    throw NSError(domain: NSPOSIXErrorDomain, code: Int(EEXIST))
}

// The recording's own name in Voice notes (n 1), or the nth beside it.
func nameFor(_ notes: URL, _ name: String, _ n: Int) -> URL {
    if n == 1 { return notes.appendingPathComponent(name) }
    let stem = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
    return notes.appendingPathComponent(ext.isEmpty ? "\(stem) (\(n))" : "\(stem) (\(n)).\(ext)")
}
