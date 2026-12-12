# Jarvis PWA

Assistente de voz em português para celular, instalável como PWA.

## Recursos
- Conversa com Google Gemini pela API segura da Vercel.
- Chave mantida no servidor em `GEMINI_API_KEY`.
- Personalidade Jarvis em português brasileiro.
- Memória de conversa local no aparelho, com opção de apagar.
- Catálogo central `apps.json`: registre nome, apelidos e URL de cada PWA; o Jarvis reconhece comandos como “abrir TVOIO”.
- Comandos locais para Google Maps, rotas, buscas de locais, YouTube, Google e WhatsApp.
- Voz configurável e fala com velocidade ajustada.
- Comandos básicos sem IA: hora, data e silêncio.

## Segurança
- A API valida método, formato, tamanho do corpo, quantidade de mensagens e tamanho individual.
- Há um limitador temporário de 20 requisições por minuto por IP e instância da função.
- **Limitação:** o contador em memória é reiniciado quando a função escala ou reinicia. Para proteção forte e compartilhada entre instâncias, configure rate limiting no Vercel Firewall ou use um armazenamento externo com contador atômico.
- Nunca exponha a chave em HTML, JavaScript público, GitHub ou variáveis com prefixos públicos.

## Variáveis Vercel
- `GEMINI_API_KEY`: chave do Google AI Studio, tipo Secret, ambiente Production (e Preview/Development se forem usados).

## Privacidade da memória
As conversas são salvas somente no armazenamento local do navegador (`localStorage`) deste aparelho. Não são sincronizadas entre dispositivos. Use **Memória → Apagar toda a memória** para removê-las.

## Deploy
O repositório GitHub está conectado à Vercel. Commits na branch `main` geram novos deployments.
