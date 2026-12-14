import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'io.github.alessandrosangalli.bukvar',
  appName: 'Bukvar',
  webDir: 'dist',
  android: {
    backgroundColor: '#f4f2ee',
  },
  plugins: {
    // Android 15+ é edge-to-edge: o WebView respeita viewport-fit=cover e o CSS
    // afasta o conteúdo das barras com env(safe-area-inset-*). A dica evita o
    // pulo de layout enquanto o WebView ainda não leu a meta tag.
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
    },
    // só o Google: deixa o SDK do Facebook e as permissões de anúncio fora do APK
    SocialLogin: {
      providers: { google: true, facebook: false, apple: false, twitter: false },
      logLevel: 1,
    },
  },
}

export default config
