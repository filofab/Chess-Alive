import type { Settings } from "../storage/settings";

export function ColorPicker({ value, onChange }: { value: Settings["color"]; onChange: (c: Settings["color"]) => void }) {
  return (
    <div className="segmented">
      {(
        [
          ["white", "Bianco"],
          ["random", "Casuale"],
          ["black", "Nero"]
        ] as const
      ).map(([c, label]) => (
        <button key={c} className={value === c ? "on" : ""} onClick={() => onChange(c)}>
          {label}
        </button>
      ))}
    </div>
  );
}
