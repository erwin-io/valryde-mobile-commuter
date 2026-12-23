// Dev-server proxy only. Override with VALRYDE_API_URL for local full-stack debugging.
export default {
  '/api': {
    target: process.env.VALRYDE_API_URL ?? 'https://valryde-api.vercel.app',
    // Always validate TLS for HTTPS targets; the optional local API uses HTTP.
    secure: true,
    changeOrigin: true,
  },
};
