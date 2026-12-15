import SwiftUI
import AdjutantKit

// MARK: - MissionControlMapView

/// Natively-drawn (SwiftUI `Canvas`/`Path`) portfolio coordination map (adj-208.3.3).
///
/// A single Canvas draws every element in one GPU-backed pass (no per-node SwiftUI views → 60fps):
/// the coordinator hub at the base, one stream per project rising to the project's node with its
/// completion ring and status beacon, the project's TASKS IN PROGRESS as waypoint nodes along the
/// stream (each with its own completion ring, status beacon, and UNCAPPED agent count), the queue
/// of tasks still to do, and a portfolio header line. All geometry comes from the pure,
/// unit-tested `MissionControlLayout`; all color from the `CRTTheme.Brand` tokens (adj-208.3.1).
///
/// **Intensity (adj-209.4.2):** each project carries a composite `activityLevel`
/// (0…1, backend-computed from agents + progress cadence + tasks in progress).
/// `MissionControlLayout.intensity(activityLevel:)` maps it to a monotonic
/// `(streamThickness, glowRadius, flowSpeed)`. A busier stream is THICKER, BRIGHTER, GLOWS more,
/// and its flow dashes move FASTER — so "busy reads hotter" at a glance. Thickness/brightness/glow
/// are visible in a static frame (so a screenshot still tells the story); flow speed is the live
/// extra via `TimelineView(.animation)`.
///
/// Consumes the real `AdjutantKit` rollup model (`ProjectStreamRollup`/`ActiveTaskRollup`/
/// `PortfolioTotals`). Completion percents are INTEGER 0–100. View-only — no tap-to-drill-down.
///
/// Accessibility & legibility:
/// - Status is encoded by SHAPE **and** color (● on-track, ◎ needs-input, ▲ blocked, ○ unknown).
/// - Agent counts are shown as exact NUMBERS (uncapped) — no "+N" truncation that hides real load.
/// - Empty portfolio renders explicit "NO ACTIVE PROJECTS" copy.
/// - The map grows its content width and scrolls horizontally past ~4 projects so labels never collide.
struct MissionControlMapView: View {
    let projects: [ProjectStreamRollup]
    let totals: PortfolioTotals

    // Only the layout constants the SCROLL container needs to size its content.
    private let hMargin: CGFloat = 46
    private let minStreamSpacing: CGFloat = 138  // below this, labels collide → grow + scroll

    var body: some View {
        GeometryReader { geo in
            let available = max(geo.size.width, 1)
            // Grow the drawable width so every stream keeps >= minStreamSpacing; scroll when it exceeds the viewport.
            let needed = CGFloat(max(projects.count - 1, 0)) * minStreamSpacing + hMargin * 2
            let contentWidth = max(available, needed)

            ScrollView(.horizontal, showsIndicators: contentWidth > available + 1) {
                MissionControlCanvasView(
                    projects: projects, totals: totals,
                    size: CGSize(width: contentWidth, height: geo.size.height)
                )
            }
        }
    }
}

/// The drawn Mission Control map at an EXPLICIT size, with NO scroll container.
///
/// Separating the drawing from `MissionControlMapView`'s `ScrollView` keeps the layout/scroll
/// concern and the rendering concern in different types (cleaner + independently testable), and
/// gives an offscreen `ImageRenderer` a scroll-free entry point — `ScrollView` renders BLANK under
/// `ImageRenderer`, which the adj-209.4.3 PNG validation harness relies on.
struct MissionControlCanvasView: View {
    let projects: [ProjectStreamRollup]
    let totals: PortfolioTotals
    let size: CGSize

    @Environment(\.crtTheme) private var theme

    // MARK: Layout constants
    private let hMargin: CGFloat = 46
    private let topMargin: CGFloat = 92      // header band + beacon + tallest node
    private let baseMargin: CGFloat = 72     // hub inset from the bottom (room for caption + legend)
    private let nodeRadius: CGFloat = 22
    private let ringWidth: CGFloat = 5
    private let labelHeight: CGFloat = 60    // the project's name and counts, below its node
    private let taskRadius: CGFloat = 12     // smaller than the project's node
    private let taskRingWidth: CGFloat = 3
    private let taskSlot: CGFloat = 44       // height each task node and its id need to stay apart from the next
    private let taskSpread: CGFloat = 46     // horizontal fan of the task nodes
    private let hubRadius: CGFloat = 17
    private let heightBand: CGFloat = 66     // vertical range of the distance-to-done encoding

    /// Base flow speed (dash phase points/sec at flowSpeed == 1). Scaled per stream by intensity.
    private let baseFlowRate: CGFloat = 26

    var body: some View {
        // TimelineView drives the animated flow; thickness/brightness/glow are STATIC so a single
        // captured frame still shows the intensity difference (used by the PNG validator).
        // Qualify SwiftUI.TimelineView — the app defines its own `TimelineView`
        // (Features/Timeline/TimelineView.swift) which shadows SwiftUI's here.
        SwiftUI.TimelineView(SwiftUI.AnimationTimelineSchedule(minimumInterval: 1.0 / 30.0, paused: false)) { timeline in
            let phase = CGFloat(timeline.date.timeIntervalSinceReferenceDate)
            mapCanvas(flowPhase: phase)
                .frame(width: size.width, height: size.height)
        }
    }

    private func mapCanvas(flowPhase: CGFloat) -> some View {
        Canvas { context, canvasSize in
            let hub = MissionControlLayout.hubAnchor(size: canvasSize, margin: baseMargin)
            let backlog = MissionControlLayout.backlogAnchor(size: canvasSize, margin: baseMargin)
            let bottom = MissionControlLayout.bottomBand(height: canvasSize.height, hubY: hub.y, hubRadius: hubRadius)

            drawBaseline(&context, size: canvasSize, hub: hub)

            if projects.isEmpty {
                drawEmptyState(&context, size: canvasSize, hub: hub)
            } else {
                let xs = MissionControlLayout.streamXPositions(
                    count: projects.count, width: canvasSize.width, margin: hMargin
                )
                let nodes: [CGPoint] = projects.indices.map { i in
                    MissionControlLayout.projectNodePosition(
                        streamX: (i < xs.count ? xs[i] : canvasSize.width / 2),
                        completionFraction: completionFraction(projects[i]),
                        topMargin: topMargin, band: heightBand
                    )
                }
                // Streams first (under the nodes), each with its own intensity.
                for (i, project) in projects.enumerated() {
                    drawStream(&context, from: hub, to: nodes[i],
                               intensity: intensity(project), flowPhase: flowPhase)
                }
                // Task nodes, then the project's own node and labels on top.
                for (i, project) in projects.enumerated() {
                    let streamX = (i < xs.count ? xs[i] : canvasSize.width / 2)
                    drawTasks(&context, project: project, streamX: streamX,
                              node: nodes[i], hub: hub, drawWidth: canvasSize.width)
                    drawProject(&context, project: project, at: nodes[i], drawWidth: canvasSize.width)
                }
                drawLegend(&context, legendY: bottom.legendY)
            }

            drawHub(&context, at: hub, captionY: bottom.captionY)
            drawBacklog(&context, at: backlog)
            drawHeader(&context, size: canvasSize)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilitySummary)
    }

    private func completionFraction(_ project: ProjectStreamRollup) -> CGFloat {
        CGFloat(project.completionPercent / 100)
    }

    private func intensity(_ project: ProjectStreamRollup) -> MissionControlLayout.Intensity {
        MissionControlLayout.intensity(activityLevel: CGFloat(project.activityLevel))
    }

    // MARK: - Baseline

    private func drawBaseline(_ context: inout GraphicsContext, size: CGSize, hub: CGPoint) {
        var line = Path()
        line.move(to: CGPoint(x: hMargin, y: hub.y))
        line.addLine(to: CGPoint(x: size.width - hMargin, y: hub.y))
        context.stroke(line, with: .color(theme.dim.opacity(0.35)), lineWidth: 1)
    }

    // MARK: - Empty state (adj-208.3.3.2)

    private func drawEmptyState(_ context: inout GraphicsContext, size: CGSize, hub: CGPoint) {
        let center = CGPoint(x: size.width / 2, y: (topMargin + hub.y) / 2)
        let title = Text("NO ACTIVE PROJECTS")
            .font(.system(size: 13, weight: .bold, design: .monospaced))
            .foregroundColor(theme.textSecondary)
        context.draw(title, at: center, anchor: .center)
        let sub = Text("No projects are reporting activity yet.")
            .font(.system(size: 10, weight: .regular, design: .monospaced))
            .foregroundColor(theme.dim)
        context.draw(sub, at: CGPoint(x: center.x, y: center.y + 18), anchor: .center)
    }

    // MARK: - Stream (intensity: thickness + brightness + animated flow)

    private func drawStream(_ context: inout GraphicsContext, from hub: CGPoint, to node: CGPoint,
                            intensity: MissionControlLayout.Intensity, flowPhase: CGFloat) {
        var path = Path()
        path.move(to: hub)
        let dy = (node.y - hub.y) * 0.5  // smooth S-curve rising from the base hub to the project's node
        path.addCurve(
            to: node,
            control1: CGPoint(x: hub.x, y: hub.y + dy),
            control2: CGPoint(x: node.x, y: node.y - dy)
        )

        // Brightness rises with heat so a busy stream reads brighter, not just thicker.
        let heat = brightness(for: intensity)
        let gradient = Gradient(colors: [
            CRTTheme.Brand.violet.opacity(0.35 + 0.55 * heat),
            CRTTheme.Brand.cyan.opacity(0.55 + 0.45 * heat)
        ])

        // Soft under-glow whose radius scales with activity (0 at idle → visible bloom when hot).
        if intensity.glowRadius > 0.5 {
            var glowCtx = context
            glowCtx.addFilter(.blur(radius: intensity.glowRadius * 0.6))
            glowCtx.stroke(path, with: .color(CRTTheme.Brand.cyan.opacity(0.20 + 0.30 * heat)),
                           style: StrokeStyle(lineWidth: intensity.streamThickness + 2, lineCap: .round))
        }

        // Base stream.
        context.stroke(
            path,
            with: .linearGradient(gradient, startPoint: hub, endPoint: node),
            style: StrokeStyle(lineWidth: intensity.streamThickness, lineCap: .round)
        )

        // Animated flow: bright dashes drifting up from the hub at a speed that scales with activity.
        let dashPhase = -flowPhase * baseFlowRate * intensity.flowSpeed
        context.stroke(
            path,
            with: .color(CRTTheme.Brand.cyanText.opacity(0.35 + 0.5 * heat)),
            style: StrokeStyle(lineWidth: max(1.5, intensity.streamThickness * 0.4),
                               lineCap: .round, dash: [3, 11], dashPhase: dashPhase)
        )
    }

    /// Normalized "heat" 0…1 recovered from the intensity's thickness (its canonical scale),
    /// used to drive brightness/opacity consistently across stream and nodes.
    private func brightness(for intensity: MissionControlLayout.Intensity) -> CGFloat {
        let cold = MissionControlLayout.intensity(activityLevel: 0).streamThickness
        let hot = MissionControlLayout.intensity(activityLevel: 1).streamThickness
        guard hot > cold else { return 1 }
        return min(max((intensity.streamThickness - cold) / (hot - cold), 0), 1)
    }

    // MARK: - Task nodes

    /// Draws each task in progress as a waypoint node fanned along the stream, between the project's
    /// labels and the hub — a small completion ring + status beacon + exact agent count, linked to
    /// the stream centerline by a thin connector. Tasks that don't fit become a "+N MORE" line.
    private func drawTasks(_ context: inout GraphicsContext, project: ProjectStreamRollup,
                           streamX: CGFloat, node: CGPoint, hub: CGPoint, drawWidth: CGFloat) {
        let bandTop = node.y + nodeRadius + labelHeight
        let bandBottom = hub.y - hubRadius - 8
        let shown = MissionControlLayout.taskNodesShown(
            of: project.activeTasks.count, bandHeight: bandBottom - bandTop, slotHeight: taskSlot
        )
        let hidden = project.activeTasks.count - shown
        guard bandBottom - bandTop >= taskSlot else { return }  // stream too short for nodes this frame

        if hidden > 0 {
            let more = Text("+\(hidden) MORE")
                .font(.system(size: 9, weight: .bold, design: .monospaced))
                .foregroundColor(theme.textSecondary)
            context.draw(more, at: CGPoint(x: streamX, y: bandBottom - taskSlot / 2), anchor: .center)
        }

        let pts = MissionControlLayout.taskNodePositions(
            count: shown,
            streamX: streamX, topY: bandTop, bottomY: hidden > 0 ? bandBottom - taskSlot : bandBottom,
            spread: taskSpread,
            minX: hMargin + taskRadius, maxX: drawWidth - hMargin - taskRadius
        )

        for (task, p) in zip(project.activeTasks, pts) {
            let fi = MissionControlLayout.intensity(activityLevel: CGFloat(task.activityLevel))
            let heat = brightness(for: fi)

            // Connector from the stream centerline to the node.
            var link = Path()
            link.move(to: CGPoint(x: streamX, y: p.y))
            link.addLine(to: p)
            context.stroke(link, with: .color(theme.dim.opacity(0.35 + 0.25 * heat)),
                           style: StrokeStyle(lineWidth: 1, dash: [2, 3]))

            // Activity glow around the node (scales with the task's own heat).
            if fi.glowRadius > 0.5 {
                let gr = taskRadius + fi.glowRadius * 0.7
                context.fill(
                    Path(ellipseIn: CGRect(x: p.x - gr, y: p.y - gr, width: gr * 2, height: gr * 2)),
                    with: .color(CRTTheme.Brand.cyan.opacity(0.10 + 0.18 * heat))
                )
            }

            // Completion ring — track + progress arc, brightened by heat.
            let r = taskRadius
            let rect = CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)
            context.stroke(Path(ellipseIn: rect), with: .color(theme.dim.opacity(0.30)), lineWidth: taskRingWidth)
            let fraction = CGFloat(task.completionPercent / 100)
            let start: CGFloat = -.pi / 2
            let end = MissionControlLayout.completionArcEndAngle(percent: fraction, startAngle: start)
            var arc = Path()
            arc.addArc(center: p, radius: r, startAngle: Angle(radians: Double(start)),
                       endAngle: Angle(radians: Double(end)), clockwise: false)
            context.stroke(arc, with: .color(CRTTheme.Brand.cyan.opacity(0.6 + 0.4 * heat)),
                           style: StrokeStyle(lineWidth: taskRingWidth, lineCap: .round))

            // Node fill.
            context.fill(Path(ellipseIn: rect.insetBy(dx: taskRingWidth, dy: taskRingWidth)),
                         with: .color(theme.background.elevated))

            // Status beacon (SHAPE + color) at the node's top-left shoulder.
            let key = MissionControlLayout.beaconKey(forStatus: task.status)
            drawBeacon(&context, at: CGPoint(x: p.x - r + 1, y: p.y - r + 1), key: key, scale: 0.62)

            // Exact, UNCAPPED agent count centered in the node (an ⓐ glyph + number).
            let count = task.agents.count
            let label = Text("\(count)")
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .foregroundColor(count > 0 ? CRTTheme.Brand.cyanText : theme.dim)
            context.draw(label, at: p, anchor: .center)

            let id = Text(task.id)
                .font(.system(size: 9, weight: .medium, design: .monospaced))
                .foregroundColor(theme.textSecondary)
            context.draw(id, at: CGPoint(x: p.x, y: p.y + r + 10), anchor: .center)
        }
    }

    // MARK: - Project cluster (node + ring + beacon + name + counts + agents)

    private func drawProject(_ context: inout GraphicsContext, project: ProjectStreamRollup, at node: CGPoint, drawWidth: CGFloat) {
        let fraction = completionFraction(project)
        let intens = intensity(project)
        let heat = brightness(for: intens)

        // Headline-node activity glow (scales with the project's composite heat).
        if intens.glowRadius > 0.5 {
            let gr = nodeRadius + intens.glowRadius
            context.fill(
                Path(ellipseIn: CGRect(x: node.x - gr, y: node.y - gr, width: gr * 2, height: gr * 2)),
                with: .color(CRTTheme.Brand.cyan.opacity(0.08 + 0.16 * heat))
            )
        }

        // Completion ring — dim track + bright progress arc.
        let ringRect = CGRect(x: node.x - nodeRadius, y: node.y - nodeRadius, width: nodeRadius * 2, height: nodeRadius * 2)
        context.stroke(Path(ellipseIn: ringRect), with: .color(theme.dim.opacity(0.3)), lineWidth: ringWidth)

        let startAngle: CGFloat = -.pi / 2
        let endAngle = MissionControlLayout.completionArcEndAngle(percent: fraction, startAngle: startAngle)
        var arc = Path()
        arc.addArc(center: node, radius: nodeRadius,
                   startAngle: Angle(radians: Double(startAngle)),
                   endAngle: Angle(radians: Double(endAngle)), clockwise: false)
        context.stroke(arc, with: .color(CRTTheme.Brand.cyan.opacity(0.7 + 0.3 * heat)), style: StrokeStyle(lineWidth: ringWidth, lineCap: .round))

        // Node fill + completion % label. With nothing under way there is no progress to state.
        context.fill(Path(ellipseIn: ringRect.insetBy(dx: ringWidth, dy: ringWidth)), with: .color(theme.background.elevated))
        let pctText = Text(project.activeTasks.isEmpty ? "–" : "\(Int(project.completionPercent.rounded()))%")
            .font(.system(size: 12, weight: .bold, design: .monospaced))
            .foregroundColor(CRTTheme.Brand.cyanText)
        context.draw(pctText, at: node, anchor: .center)

        // Status beacon above the node — SHAPE + color (not color-only).
        let beaconKey = MissionControlLayout.beaconKey(forStatus: project.status)
        drawBeacon(&context, at: CGPoint(x: node.x, y: node.y - nodeRadius - 12), key: beaconKey)

        // Label cluster: project name + two lines of task counts + exact agent count. Kept narrow
        // and horizontally CLAMPED as a group so the outermost projects' labels never clip.
        let name = Text(project.name.uppercased())
            .font(.system(size: 10, weight: .semibold, design: .monospaced))
            .foregroundColor(theme.textPrimary)

        let remaining = project.tasksInProgress + project.tasksTodo
        let badgeScale = MissionControlLayout.remainingBadgeScale(remaining: remaining, maxScale: 1.15)
        let badgeFont = Font.system(size: 8.5 * badgeScale, weight: .medium, design: .monospaced)
        let inProgressLine = Text("\(project.tasksInProgress) IN PROGRESS").font(badgeFont).foregroundColor(CRTTheme.Brand.violetText)
        let todoLine = Text("\(project.tasksTodo) TO DO").font(badgeFont).foregroundColor(CRTTheme.Brand.violetText)

        let nameResolved = context.resolve(name)
        let inProgressResolved = context.resolve(inProgressLine)
        let clusterWidth = max(
            nameResolved.measure(in: CGSize(width: drawWidth, height: 40)).width,
            inProgressResolved.measure(in: CGSize(width: drawWidth, height: 40)).width
        )
        let labelX = MissionControlLayout.clampedCenterX(
            desiredCenterX: node.x, labelWidth: clusterWidth, drawWidth: drawWidth, margin: hMargin
        )

        context.draw(nameResolved, at: CGPoint(x: labelX, y: node.y + nodeRadius + 13), anchor: .center)
        context.draw(inProgressResolved, at: CGPoint(x: labelX, y: node.y + nodeRadius + 27), anchor: .center)
        context.draw(context.resolve(todoLine), at: CGPoint(x: labelX, y: node.y + nodeRadius + 39), anchor: .center)

        // Exact, UNCAPPED project agent total (no 5-dot cap). A representative status dot + the true number.
        drawAgentTotal(&context, agents: project.agents, agentCount: project.agentCount,
                       centerX: labelX, y: node.y + nodeRadius + 54)
    }

    // MARK: - Status beacon shapes (adj-208.3.3.1)

    /// Redundant SHAPE + color encoding so status is legible without relying on hue alone.
    private func drawBeacon(_ context: inout GraphicsContext, at c: CGPoint, key: MissionControlLayout.BeaconKey, scale: CGFloat = 1) {
        let color = beaconColor(key)
        let r: CGFloat = 6 * scale
        context.fill(Path(ellipseIn: CGRect(x: c.x - r - 3 * scale, y: c.y - r - 3 * scale, width: (r + 3 * scale) * 2, height: (r + 3 * scale) * 2)),
                     with: .color(color.opacity(0.22)))  // halo
        switch key {
        case .green:  // ● solid disc
            context.fill(Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2)), with: .color(color))
        case .amber:  // ◎ ring + center dot
            context.stroke(Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2)), with: .color(color), lineWidth: 2 * scale)
            context.fill(Path(ellipseIn: CGRect(x: c.x - 2 * scale, y: c.y - 2 * scale, width: 4 * scale, height: 4 * scale)), with: .color(color))
        case .red:    // ▲ filled triangle (alert)
            context.fill(trianglePath(center: c, radius: r + 1 * scale), with: .color(color))
        case .neutral:  // ○ hollow thin ring
            context.stroke(Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2)), with: .color(color), lineWidth: 1.5 * scale)
        }
    }

    private func trianglePath(center c: CGPoint, radius r: CGFloat) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: c.x, y: c.y - r))
        p.addLine(to: CGPoint(x: c.x + r * 0.9, y: c.y + r * 0.75))
        p.addLine(to: CGPoint(x: c.x - r * 0.9, y: c.y + r * 0.75))
        p.closeSubpath()
        return p
    }

    /// Exact, UNCAPPED agent readout for a project: a representative status dot + the true count and
    /// the word AGENTS. Replaces the old 5-dot "+N" cap so real load is never hidden (adj-209.4.2).
    private func drawAgentTotal(_ context: inout GraphicsContext, agents: [ProjectAgent], agentCount: Int, centerX: CGFloat, y: CGFloat) {
        let count = max(agentCount, agents.count)
        guard count > 0 else { return }
        // Pick the most severe status present so the dot colour reflects the worst-case agent.
        let dotColor = agentColor(dominantStatus(agents))
        let text = Text("\(count) AGENT\(count == 1 ? "" : "S")")
            .font(.system(size: 9, weight: .bold, design: .monospaced))
            .foregroundColor(theme.textSecondary)
        let resolved = context.resolve(text)
        let sz = resolved.measure(in: CGSize(width: 200, height: 20))
        let dotR: CGFloat = 3.5
        let gap: CGFloat = 6
        let totalW = dotR * 2 + gap + sz.width
        let startX = centerX - totalW / 2
        context.fill(Path(ellipseIn: CGRect(x: startX, y: y - dotR, width: dotR * 2, height: dotR * 2)), with: .color(dotColor))
        context.draw(resolved, at: CGPoint(x: startX + dotR * 2 + gap, y: y), anchor: .leading)
    }

    /// The most severe status among a project's agents (blocked > working > idle > other),
    /// so a single summary dot flags trouble rather than averaging it away.
    private func dominantStatus(_ agents: [ProjectAgent]) -> String {
        let order = ["blocked", "working", "idle"]
        for s in order where agents.contains(where: { $0.status.lowercased() == s }) { return s }
        return agents.first?.status ?? "offline"
    }

    // MARK: - Legend (adj-208.3.3.1 — names the shapes so they aren't color-only)

    private func drawLegend(_ context: inout GraphicsContext, legendY y: CGFloat) {
        var x = hMargin
        for (key, label) in [(MissionControlLayout.BeaconKey.green, "ON TRACK"),
                             (.amber, "NEEDS INPUT"),
                             (.red, "BLOCKED")] {
            drawBeacon(&context, at: CGPoint(x: x + 5, y: y), key: key)
            let text = Text(label)
                .font(.system(size: 8, weight: .medium, design: .monospaced))
                .foregroundColor(theme.dim)
            context.draw(text, at: CGPoint(x: x + 14, y: y), anchor: .leading)
            x += 14 + CGFloat(label.count) * 5.4 + 16
        }
    }

    // MARK: - Hub

    private func drawHub(_ context: inout GraphicsContext, at hub: CGPoint, captionY: CGFloat) {
        let rect = CGRect(x: hub.x - hubRadius, y: hub.y - hubRadius, width: hubRadius * 2, height: hubRadius * 2)
        context.fill(Path(ellipseIn: rect.insetBy(dx: -6, dy: -6)), with: .color(CRTTheme.Brand.violet.opacity(0.18)))  // halo
        context.fill(Path(ellipseIn: rect), with: .color(theme.background.elevated))
        context.stroke(Path(ellipseIn: rect), with: .color(CRTTheme.Brand.violet), lineWidth: 2.5)
        context.draw(Text("ADJ").font(.system(size: 11, weight: .bold, design: .monospaced)).foregroundColor(CRTTheme.Brand.violetText),
                     at: hub, anchor: .center)
        context.draw(Text("COORDINATOR").font(.system(size: 8, weight: .medium, design: .monospaced)).foregroundColor(theme.dim),
                     at: CGPoint(x: hub.x, y: captionY), anchor: .center)
    }

    // MARK: - Queue of tasks to do

    private func drawBacklog(_ context: inout GraphicsContext, at backlog: CGPoint) {
        let queued = max(0, totals.tasksTodo)
        let bars = min(queued, 3)
        for i in 0..<max(bars, 1) {
            let w: CGFloat = 26 - CGFloat(i) * 4
            let rect = CGRect(x: backlog.x - w / 2, y: backlog.y - 14 - CGFloat(i) * 6, width: w, height: 4)
            let filled = i < bars
            context.fill(Path(roundedRect: rect, cornerRadius: 2),
                         with: .color(filled ? CRTTheme.Brand.cyan.opacity(0.7) : theme.dim.opacity(0.3)))
        }
        context.draw(Text(queued > 0 ? "QUEUE +\(queued)" : "QUEUE 0").font(.system(size: 8, weight: .medium, design: .monospaced)).foregroundColor(theme.dim),
                     at: CGPoint(x: backlog.x, y: backlog.y + 6), anchor: .center)
    }

    // MARK: - Portfolio header

    private func drawHeader(_ context: inout GraphicsContext, size: CGSize) {
        context.draw(Text("MISSION CONTROL").font(.system(size: 13, weight: .bold, design: .monospaced)).foregroundColor(CRTTheme.Brand.cyanText),
                     at: CGPoint(x: hMargin, y: 22), anchor: .leading)

        let pct = Int(totals.completionPercent.rounded())  // already 0–100
        let stats = Text("\(totals.projects) PROJ · \(pct)% · \(totals.agentsActive) AGENTS · \(totals.tasksInProgress) IN PROGRESS · \(totals.tasksTodo) TO DO")
            .font(.system(size: 9, weight: .medium, design: .monospaced))
            .foregroundColor(theme.textSecondary)
        context.draw(stats, at: CGPoint(x: hMargin, y: 40), anchor: .leading)

        // Attention chips: blocked / needs-input, only when non-zero. Outline-only (no fill).
        var chipX = size.width - hMargin
        if totals.blocked > 0 {
            chipX = drawChip(&context, text: "\(totals.blocked) BLOCKED", color: CRTTheme.State.error, rightX: chipX, y: 30)
        }
        if totals.needsInput > 0 {
            _ = drawChip(&context, text: "\(totals.needsInput) NEEDS INPUT", color: CRTTheme.State.warning, rightX: chipX, y: 30)
        }
    }

    /// Draws a right-anchored, outline-only status chip; returns the x where the next chip (to its left) ends.
    private func drawChip(_ context: inout GraphicsContext, text: String, color: Color, rightX: CGFloat, y: CGFloat) -> CGFloat {
        let label = Text(text).font(.system(size: 9, weight: .bold, design: .monospaced)).foregroundColor(color)
        let resolved = context.resolve(label)
        let sz = resolved.measure(in: CGSize(width: 400, height: 40))
        let padding: CGFloat = 8
        let width = sz.width + padding * 2
        let rect = CGRect(x: rightX - width, y: y - 9, width: width, height: 18)
        context.stroke(Path(roundedRect: rect, cornerRadius: 4), with: .color(color.opacity(0.7)), lineWidth: 1)
        context.draw(resolved, at: CGPoint(x: rect.midX, y: rect.midY), anchor: .center)
        return rect.minX - 8
    }

    // MARK: - Color mapping

    private func beaconColor(_ key: MissionControlLayout.BeaconKey) -> Color {
        switch key {
        case .green:   return CRTTheme.State.success
        case .amber:   return CRTTheme.State.warning
        case .red:     return CRTTheme.State.error
        case .neutral: return theme.dim
        }
    }

    private func agentColor(_ status: String) -> Color {
        switch status.lowercased() {
        case "working": return CRTTheme.State.success
        case "idle":    return CRTTheme.State.info
        case "blocked": return CRTTheme.State.error
        default:        return CRTTheme.State.offline
        }
    }

    // MARK: - Accessibility

    private var accessibilitySummary: String {
        if projects.isEmpty {
            return "Mission Control. No active projects are reporting activity."
        }
        let pct = Int(totals.completionPercent.rounded())
        var parts = ["Mission Control. \(totals.projects) projects, \(pct) percent complete, \(totals.agentsActive) active agents, \(totals.tasksInProgress) tasks in progress and \(totals.tasksTodo) to do."]
        if totals.blocked > 0 { parts.append("\(totals.blocked) blocked.") }
        if totals.needsInput > 0 { parts.append("\(totals.needsInput) need input.") }
        for p in projects {
            let progress = p.activeTasks.isEmpty ? "nothing under way" : "\(Int(p.completionPercent.rounded())) percent"
            let activity = Int((p.activityLevel * 100).rounded())
            parts.append("\(p.name): \(p.status.replacingOccurrences(of: "_", with: " ")), \(progress), activity \(activity) percent, \(p.tasksInProgress) tasks in progress and \(p.tasksTodo) to do, \(p.agentCount) agents.")
        }
        return parts.joined(separator: " ")
    }
}

// MARK: - Preview

#if DEBUG
/// Sample portfolios for previews (real `AdjutantKit` rollup types). Percents are 0–100; activityLevel 0–1.
private enum MissionControlPreviewData {
    static func agents(_ statuses: [String]) -> [ProjectAgent] {
        statuses.enumerated().map { ProjectAgent(id: "a\($0.offset)", status: $0.element) }
    }

    static func working(_ count: Int) -> [ProjectAgent] {
        agents(Array(repeating: "working", count: count))
    }

    /// Everything idle and cool (streams thin, dim, barely flowing).
    static let low: [ProjectStreamRollup] = [
        ProjectStreamRollup(
            projectId: "adjutant", name: "Adjutant",
            completionPercent: 30, tasksTodo: 7, tasksInProgress: 2, agents: agents(["idle"]),
            activeTasks: [
                ActiveTaskRollup(id: "T-1", title: "Project selector", completionPercent: 40, subtasksDone: 2, subtasksTotal: 5, agents: agents(["idle"]), activityLevel: 0.05),
                ActiveTaskRollup(id: "T-2", title: "Map", completionPercent: 20, subtasksDone: 1, subtasksTotal: 5),
            ],
            activityLevel: 0.06
        ),
        ProjectStreamRollup(projectId: "bloomfolio", name: "Bloomfolio", tasksTodo: 4, activityLevel: 0.02),
    ]

    /// The same two projects, hot: many agents, high activity, one of them blocked.
    static let high: [ProjectStreamRollup] = [
        ProjectStreamRollup(
            projectId: "adjutant", name: "Adjutant",
            completionPercent: 30, tasksTodo: 7, tasksInProgress: 7, agents: working(7),
            activeTasks: [
                ActiveTaskRollup(id: "T-1", title: "Project selector", completionPercent: 40, subtasksDone: 2, subtasksTotal: 5, agents: working(3), activityLevel: 0.95),
                ActiveTaskRollup(id: "T-2", title: "Map", completionPercent: 20, subtasksDone: 1, subtasksTotal: 5, agents: working(4), activityLevel: 0.88),
            ],
            activityLevel: 0.96
        ),
        ProjectStreamRollup(
            projectId: "bloomfolio", name: "Bloomfolio",
            completionPercent: 60, tasksTodo: 4, tasksInProgress: 2, agents: agents(["working", "working", "blocked"]),
            status: "blocked",
            activeTasks: [
                ActiveTaskRollup(id: "T-3", title: "Cards", completionPercent: 60, subtasksDone: 3, subtasksTotal: 5, agents: agents(["working", "working", "blocked"]), activityLevel: 0.72, status: "blocked"),
            ],
            activityLevel: 0.80
        ),
    ]

    /// One project with more under way than its stream can hold.
    static let crowded: [ProjectStreamRollup] = [
        ProjectStreamRollup(
            projectId: "runway", name: "Runway",
            completionPercent: 45, tasksTodo: 22, tasksInProgress: 14,
            agents: agents(["working", "working", "idle", "working", "blocked", "working"]),
            status: "needs_input",
            activeTasks: (0..<14).map(crowdedTask),
            activityLevel: 0.7
        ),
    ]

    private static func crowdedTask(_ i: Int) -> ActiveTaskRollup {
        let isStaffed = i < 5
        return ActiveTaskRollup(
            id: "T-\(i + 10)",
            title: "Task \(i + 10)",
            completionPercent: Double(95 - i * 7),
            agents: isStaffed ? working(1) : [],
            activityLevel: isStaffed ? 0.9 - Double(i) * 0.15 : 0.05,
            status: i == 2 ? "blocked" : "on_track"
        )
    }

    static func totals(_ projects: [ProjectStreamRollup]) -> PortfolioTotals {
        PortfolioTotals(
            projects: projects.count,
            agentsActive: projects.reduce(0) { $0 + $1.agentCount },
            tasksTodo: projects.reduce(0) { $0 + $1.tasksTodo },
            tasksInProgress: projects.reduce(0) { $0 + $1.tasksInProgress },
            blocked: projects.filter { $0.status == "blocked" }.count,
            needsInput: projects.filter { $0.status == "needs_input" }.count,
            completionPercent: projects.isEmpty ? 0 :
                projects.reduce(0) { $0 + $1.completionPercent } / Double(projects.count)
        )
    }
}

#Preview("Mission Control — quiet") {
    MissionControlMapView(projects: MissionControlPreviewData.low, totals: MissionControlPreviewData.totals(MissionControlPreviewData.low))
        .frame(height: 560)
        .background(CRTTheme.ColorTheme.starcraft.background.screen)
        .crtTheme(.starcraft)
}

#Preview("Mission Control — busy") {
    MissionControlMapView(projects: MissionControlPreviewData.high, totals: MissionControlPreviewData.totals(MissionControlPreviewData.high))
        .frame(height: 560)
        .background(CRTTheme.ColorTheme.starcraft.background.screen)
        .crtTheme(.starcraft)
}

#Preview("Mission Control — more tasks than fit") {
    MissionControlMapView(projects: MissionControlPreviewData.crowded, totals: MissionControlPreviewData.totals(MissionControlPreviewData.crowded))
        .frame(height: 560)
        .background(CRTTheme.ColorTheme.starcraft.background.screen)
        .crtTheme(.starcraft)
}

#Preview("Mission Control — empty") {
    MissionControlMapView(projects: [], totals: MissionControlPreviewData.totals([]))
        .frame(height: 560)
        .background(CRTTheme.ColorTheme.starcraft.background.screen)
        .crtTheme(.starcraft)
}
#endif
