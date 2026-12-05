import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react-swc'
import basicSsl from '@vitejs/plugin-basic-ssl'

// Use `npm run dev:https` for camera/mobile secure context.
// Use `npm run dev:http` when a browser/device cannot accept the local HTTPS cert.
export default defineConfig(({ mode }) => {
    const useHttps = mode !== 'http'

    return {
        plugins: [
            react(),
            useHttps && basicSsl()
        ].filter(Boolean),
        server: {
            host: true,
            https: useHttps,
            strictPort: true,
            proxy: {
                '/api': {
                    target: 'http://127.0.0.1:5000',
                    changeOrigin: true,
                    secure: false
                },
                '/uploads': {
                    target: 'http://127.0.0.1:5000',
                    changeOrigin: true,
                    secure: false
                }
            }
        }
    }
})
