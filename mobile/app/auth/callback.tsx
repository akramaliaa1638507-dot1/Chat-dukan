import { Redirect } from "expo-router";

/** The Google sign-in deep link may also open here (Android). The code is handled by the sign-in call itself. */
export default function AuthCallback() {
  return <Redirect href="/" />;
}
