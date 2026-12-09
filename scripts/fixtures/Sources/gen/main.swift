import Foundation
import PathKit
import XcodeProj

let args = CommandLine.arguments
guard args.count == 4, args[1] == "to-xcproj" else {
    FileHandle.standardError.write(Data("Usage: gen to-xcproj <in.xcodeproj> <out.xcodeproj>\n".utf8))
    exit(2)
}

let project = try XcodeProj(path: Path(args[2]))
let output = Path(args[3])
try output.mkpath()
try project.writeXCProj(path: output)
