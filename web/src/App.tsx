import { useState } from "react";
import { type Settings, loadSettings, saveSettings } from "./storage/settings";
import { Archive } from "./ui/Archive";
import { Home } from "./ui/Home";
import { PlayScreen } from "./ui/PlayScreen";
import type { GameSetup } from "./ui/setup";
import { SettingsScreen } from "./ui/SettingsScreen";

type Screen = { name: "home" } | { name: "play"; setup: GameSetup } | { name: "archive" } | { name: "settings" };

export function App() {
  const [screen, setScreen] = useState<Screen>({ name: "home" });
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const setSettings = (s: Settings) => {
    setSettingsState(s);
    saveSettings(s);
  };
  const home = () => setScreen({ name: "home" });
  const play = (setup: GameSetup) => setScreen({ name: "play", setup });

  switch (screen.name) {
    case "play":
      return <PlayScreen setup={screen.setup} settings={settings} setSettings={setSettings} onExit={home} />;
    case "archive":
      return <Archive settings={settings} onStart={play} onBack={home} />;
    case "settings":
      return <SettingsScreen settings={settings} setSettings={setSettings} onBack={home} />;
    default:
      return (
        <Home
          settings={settings}
          setSettings={setSettings}
          onStart={play}
          onArchive={() => setScreen({ name: "archive" })}
          onSettings={() => setScreen({ name: "settings" })}
        />
      );
  }
}
