// Dev-server proxy only. Override with VALRYDE_API_URL for an approved test API.
export default {
  '/api': {
    target: process.env.VALRYDE_API_URL ?? 'http://127.0.0.1:3000',
    // Always validate TLS for HTTPS targets; the local default uses HTTP.
    secure: true,
    changeOrigin: true,
  },
};
