// The test world's stand-in for the Voice Memos helper's folder window: a
// plain bookmark (no security scope) to a scratch folder, written where the
// helper keeps the access the window gives, so a case can run the helper's
// copy step with no window. It is built at run time on the Mac with Apple's
// command line tools (xcrun swiftc), as the video fixture tool is, and uses
// only Apple's Foundation. It reads and changes nothing but the bookmark file.
//
//     plain-bookmark <folder> <bookmark file>
//
// Exit 0, or 1 with one line on stderr.
import Foundation

func fail(_ line: String) -> Never {
    FileHandle.standardError.write((line + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 3 else { fail("Use: plain-bookmark <folder> <bookmark file>") }
do {
    let data = try URL(fileURLWithPath: args[1], isDirectory: true)
        .bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
    try data.write(to: URL(fileURLWithPath: args[2]), options: .atomic)
} catch {
    fail("no bookmark: \(error.localizedDescription)")
}
