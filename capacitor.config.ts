import type { CapacitorConfig } from '@capacitor/cli'
import { PRODUCT_NAME } from './src/brand'

const config: CapacitorConfig = {
  appId: 'com.arshia.planner',
  appName: PRODUCT_NAME,
  webDir: 'dist',
  server: {
    androidScheme: 'https'
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_planner',
      iconColor: '#14B8A6'
    }
  }
}

export default config
