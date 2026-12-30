import AppKit
import Foundation

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: swift generate-icon.swift <output.icns>\n", stderr)
    exit(1)
}

let outputPath = CommandLine.arguments[1]

func renderPNG(pixels: Int) throws -> Data {
    let s = CGFloat(pixels)
    let scale = s / 1024.0
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: pixels,
        pixelsHigh: pixels,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .calibratedRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ) else {
        throw NSError(domain: "icon", code: 1)
    }

    NSGraphicsContext.saveGraphicsState()
    guard let ctx = NSGraphicsContext(bitmapImageRep: rep) else {
        throw NSError(domain: "icon", code: 2)
    }
    NSGraphicsContext.current = ctx
    ctx.cgContext.scaleBy(x: scale, y: scale)

    let rect = NSRect(x: 0, y: 0, width: 1024, height: 1024)
    let plateRect = rect.insetBy(dx: 96, dy: 96)
    let platePath = NSBezierPath(roundedRect: plateRect, xRadius: 186, yRadius: 186)

    let gradient = NSGradient(colors: [
        NSColor(calibratedRed: 0.22, green: 0.56, blue: 0.99, alpha: 1.0),
        NSColor(calibratedRed: 0.11, green: 0.36, blue: 0.88, alpha: 1.0)
    ])!
    gradient.draw(in: platePath, angle: -90)

    NSColor.white.withAlphaComponent(0.16).setStroke()
    platePath.lineWidth = 8
    platePath.stroke()

    NSColor.white.withAlphaComponent(0.95).setFill()
    NSBezierPath(roundedRect: NSRect(x: 248, y: 586, width: 390, height: 84), xRadius: 42, yRadius: 42).fill()

    NSColor.white.withAlphaComponent(0.78).setFill()
    NSBezierPath(roundedRect: NSRect(x: 332, y: 454, width: 444, height: 84), xRadius: 42, yRadius: 42).fill()

    NSColor.white.withAlphaComponent(0.55).setFill()
    NSBezierPath(roundedRect: NSRect(x: 248, y: 322, width: 296, height: 84), xRadius: 42, yRadius: 42).fill()

    NSColor.white.setFill()
    NSBezierPath(ovalIn: NSRect(x: 598, y: 280, width: 176, height: 176)).fill()

    let checkPath = NSBezierPath()
    checkPath.lineWidth = 24
    checkPath.lineCapStyle = .round
    checkPath.lineJoinStyle = .round
    checkPath.move(to: NSPoint(x: 646, y: 368))
    checkPath.line(to: NSPoint(x: 676, y: 336))
    checkPath.line(to: NSPoint(x: 730, y: 398))
    NSColor(calibratedRed: 0.13, green: 0.40, blue: 0.90, alpha: 1.0).setStroke()
    checkPath.stroke()

    NSGraphicsContext.restoreGraphicsState()

    guard let pngData = rep.representation(using: .png, properties: [:]) else {
        throw NSError(domain: "icon", code: 3)
    }
    return pngData
}

func appendUInt32BE(_ data: inout Data, _ value: UInt32) {
    var be = value.bigEndian
    withUnsafeBytes(of: &be) { data.append(contentsOf: $0) }
}

// Standard modern macOS PNG-backed ICNS chunk types
let chunks: [(String, Int)] = [
    ("icp4", 16),
    ("icp5", 32),
    ("icp6", 64),
    ("ic07", 128),
    ("ic08", 256),
    ("ic09", 512),
    ("ic10", 1024),
    ("ic11", 32),
    ("ic12", 64),
    ("ic13", 256),
    ("ic14", 512)
]

var body = Data()
for (code, px) in chunks {
    let png = try renderPNG(pixels: px)
    body.append(contentsOf: code.utf8)
    appendUInt32BE(&body, UInt32(8 + png.count))
    body.append(png)
}

var icns = Data()
icns.append(contentsOf: "icns".utf8)
appendUInt32BE(&icns, UInt32(8 + body.count))
icns.append(body)

try icns.write(to: URL(fileURLWithPath: outputPath))
