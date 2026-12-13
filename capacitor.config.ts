import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'io.github.alessandrosangalli.leitorrusso',
  appName: 'Leitor de russo',
  webDir: 'dist',
  android: {
    backgroundColor: '#f4f2ee',
  },
  plugins: {
    // só o Google: deixa o SDK do Facebook e as permissões de anúncio fora do APK
    SocialLogin: {
      providers: { google: true, facebook: false, apple: false, twitter: false },
      logLevel: 1,
    },
  },
}

export default config
