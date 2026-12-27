//ClimaLens - versão 1.0.0
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],  
  base: '/climalens/',
  // O worker importa o Pyodide de um endereço externo; isso exige o formato de módulo ES
  worker: { format: 'es' },
})
