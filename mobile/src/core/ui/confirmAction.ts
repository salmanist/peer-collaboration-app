import { Alert } from "react-native";

import "./appDialog"; // makes Alert.alert render the in-app themed dialog on web

export function confirmAction(
  title: string,
  message: string,
  onConfirm: () => void | Promise<void>,
  confirmLabel = "Confirm",
  destructive = false,
) {
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    {
      text: confirmLabel,
      style: destructive ? "destructive" : "default",
      onPress: () => void onConfirm(),
    },
  ]);
}
