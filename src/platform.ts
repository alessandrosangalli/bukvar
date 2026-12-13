import { Capacitor } from '@capacitor/core'

/** True inside the Android app, false in the browser. */
export const isNative = Capacitor.isNativePlatform()
