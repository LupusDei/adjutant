# The iPhone app

Adjutant on your phone: overview, chat, agents, projects, tasks, timeline, proposals and questions, with push notifications, home screen widgets and a Live Activity. It is written in SwiftUI and needs iOS 26, and Xcode 26 to build it.

## Run it

Open `Adjutant.xcodeproj`, choose the **Adjutant** scheme and run it. The first time, the app asks for the address of your server.

To try it out with sample data, start `npm run sandbox` in the main folder. It prints the command that opens the app in the simulator on the sandbox. Without that, an app in the simulator may talk to the Adjutant that really runs on your Mac.

## Where things are

| Folder | What it has |
|---|---|
| `Adjutant/Features/`, `Adjutant/Sources/Features/` | the screens, each with its view model |
| `Adjutant/Core/` | navigation, app state, and the services that load data and keep it up to date |
| `Adjutant/Theme/`, `Adjutant/Sources/UI/` | colors, type and the shared controls that make it look like an old terminal |
| `AdjutantKit/` | a package of its own with the API client and the data types |
| `AdjutantWidgets/` | the widgets and the Live Activity |
| `AdjutantTests/` | tests that need the app |

## Adding files

- **App code** in `Adjutant/` is found by itself, because it is a Swift package (`Package.swift`). Adding such a file to the Xcode project as well breaks the build. The only exceptions are `AdjutantApp.swift` and `AppDelegate.swift`.
- **A test** in `AdjutantTests/` has to be added to the Xcode project, or it never runs. The same goes for files in `AdjutantWidgets/`.

## Tests

Most logic is in the package, where tests take seconds and need no simulator:

```bash
cd AdjutantKit && swift test
```

The same package checks itself against a real server, with `npm run sandbox` running in the main folder:

```bash
cd AdjutantKit && ADJUTANT_SANDBOX=http://127.0.0.1:4310 swift test --filter SandboxTests
```

The tests of the app itself need a simulator:

```bash
xcodebuild test -scheme Adjutant -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -parallel-testing-enabled NO -skip-testing:AdjutantUITests
```

`AdjutantUITests` has only the empty tests that Xcode creates.

## Releasing

Raise `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in the Xcode project, in the last commit you push to `main`. GitHub then builds the app and sends it to TestFlight. How that was set up is in [docs/ios-deployment-setup.md](../docs/ios-deployment-setup.md).

How the talking avatar floats above the app and other apps is in [docs/bridge-pip-ios.md](../docs/bridge-pip-ios.md).
