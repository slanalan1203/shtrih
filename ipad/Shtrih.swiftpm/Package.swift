// swift-tools-version: 5.9
import PackageDescription
import AppleProductTypes

let package = Package(
    name: "Shtrih",
    defaultLocalization: "ru",
    platforms: [.iOS("17.5")],
    products: [
        .iOSApplication(
            name: "Штрих",
            targets: ["Classroom"],
            bundleIdentifier: "space.shtrih.classroom",
            displayVersion: "1.1",
            bundleVersion: "2",
            appIcon: .placeholder(icon: .pencil),
            accentColor: .presetColor(.green),
            supportedDeviceFamilies: [.pad],
            supportedInterfaceOrientations: [
                .portrait, .portraitUpsideDown(.when(deviceFamilies: [.pad])),
                .landscapeLeft, .landscapeRight
            ],
            capabilities: [
                .camera(purposeString: "Камера нужна, чтобы собеседник видел вас на уроке."),
                .microphone(purposeString: "Микрофон передаёт ваш голос второму участнику занятия."),
                .localNetwork(
                    purposeString: "Для подключения к вашему Mac по адресу из окна «Подключить iPad».",
                    bonjourServiceTypes: []
                )
            ]
        )
    ],
    targets: [.executableTarget(name: "Classroom", path: ".")]
)
