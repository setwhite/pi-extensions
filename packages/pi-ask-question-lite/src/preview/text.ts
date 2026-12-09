import { type Component, Text } from "@earendil-works/pi-tui";

export function textComponent(previous: Component | undefined): Text {
	return previous instanceof Text ? previous : new Text("", 0, 0);
}
