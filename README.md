# Jarvis PWA

Assistente de voz em português para celular, instalável como PWA.

## Recursos
- Conversa com Google Gemini pela API segura da Vercel.
- Fallback automático para Groq e OpenRouter quando Gemini retorna erro temporário (limite/indisponibilidade).
- Pesquisa web sob solicitação explícita: Tavily como primeira opção e Serper como fallback.
- Extração de página via Firecrawl quando o usuário pede para ler/resumir/analisar um link.
- Todas as chaves permanecem exclusivamente no servidor da Vercel.
- Personalidade Jarvis em português brasileiro.
- Memória de conversa local no aparelho, com opção de apagar.
- Catálogo central `apps.json`: registre nome, apelidos e URL de cada PWA; o Jarvis reconhece comandos como “abrir TVOIO”.
- Comandos locais para Google Maps, rotas, buscas de locais, YouTube, Google e WhatsApp.
- Voz neural masculina ElevenLabs opcional, com fallback automático para a voz nativa do Android.
- Controle para ativar/desativar a voz neural e economizar créditos.
- Comandos básicos sem IA: hora, data e silêncio.

## Segurança
- A API valida método, formato, tamanho do corpo, quantidade de mensagens e tamanho individual.
- Há um limitador temporário de 20 requisições por minuto por IP e instância da função.
- **Limitação:** o contador em memória é reiniciado quando a função escala ou reinicia. Para proteção forte e compartilhada entre instâncias, configure rate limiting no Vercel Firewall ou use um armazenamento externo com contador atômico.
- Nunca exponha a chave em HTML, JavaScript público, GitHub ou variáveis com prefixos públicos.

## Variáveis Vercel
- `GEMINI_API_KEY`: chave do Google AI Studio, ambiente Production.
- `GROQ_API_KEY`: provedor alternativo de IA.
- `OPENROUTER_API_KEY`: segundo provedor alternativo de IA.
- `TAVILY_API_KEY`: pesquisa web principal.
- `SERPER_API_KEY`: fallback de pesquisa web.
- `FIRECRAWL_API_KEY`: extração de páginas quando solicitada.
- `ELEVENLABS_API_KEY`: usada somente pelo endpoint seguro `api/voice.js`; nunca é enviada ao navegador.
- `ELEVENLABS_VOICE_ID` (opcional): permite substituir o ID padrão da voz masculina.
- `HUGGINGFACE_API_KEY`: cadastrada, mas ainda não integrada.

Pesquisa externa só é acionada quando a mensagem pede pesquisa na internet/atualidades. Firecrawl só é acionado quando a mensagem contém uma URL e um pedido explícito de leitura, resumo, extração ou análise.

## Voz neural
A voz neural é opcional e pode ser desligada em **Conexão → Voz neural masculina ElevenLabs**. Quando ativada, o texto é enviado ao endpoint `/api/voice` e o áudio é gerado com `eleven_flash_v2_5`. Se a API falhar, o Jarvis usa a voz nativa do celular. O endpoint limita o texto a 1.200 caracteres e 10 chamadas por minuto por IP. O plano gratuito tem cota mensal limitada; chamadas de voz consomem créditos. A voz padrão Roger está sujeita à disponibilidade da conta e à substituição anunciada pela ElevenLabs para 31/12/2026; se não estiver liberada, configure `ELEVENLABS_VOICE_ID` com uma voz que sua conta possa usar pela API.

## Privacidade da memória
As conversas são salvas somente no armazenamento local do navegador (`localStorage`) deste aparelho. Não são sincronizadas entre dispositivos. Use **Memória → Apagar toda a memória** para removê-las.

## Deploy
O repositório GitHub está conectado à Vercel. Commits na branch `main` geram novos deployments.


## Voz masculina e cache local
- Voz principal: Gemini TTS `gemini-3.8-flash-lite-tts`, chamado somente pelo endpoint seguro `api/voice.js`.
- Usa a variável existente `GEMINI_API_KEY` no servidor da Vercel; nenhuma chave é enviada ao navegador.
- Voz padrão masculina: `Algieba`; também há opções masculinas para seleção no painel.
- Velocidade padrão: 1.0x. Fallback para a voz nativa do Android ativado por padrão.
- O áudio é armazenado localmente no IndexedDB por até 7 dias, limitado a 50 MB. A chave do cache considera texto, voz e velocidade.
- O cache é individual por aparelho e não sincroniza entre dispositivos. Respostas novas continuam gerando áudio; frases idênticas com a mesma voz e velocidade podem ser reutilizadas.
- ElevenLabs deixa de ser o provedor principal de voz; a variável antiga pode permanecer cadastrada sem ser utilizada.
- O teste Gemini TTS no painel gera um áudio curto e pode consumir uma pequena quantidade da cota.


## Interface de conversa por voz e perfil local
- O círculo central é um botão: toque para iniciar a escuta; durante a escuta, toque novamente para encerrar.
- O campo de escrita fica em um composer compacto, com botão circular de envio.
- A legenda orienta: “Toque no círculo para falar com Jarvis”.
- Na primeira abertura, o Jarvis pergunta como chamar a pessoa. O nome fica salvo apenas no armazenamento local deste navegador e é incluído no contexto da conversa.
- O botão com o nome no cabeçalho permite trocar o usuário do aparelho.
- O nome salvo não é reconhecimento biométrico nem identificação automática pela voz. Em aparelho compartilhado, cada pessoa deve trocar o perfil antes de conversar; o histórico de conversas existente continua sendo local e compartilhado neste navegador.

## 🎬 Gerar vídeo (Hugging Face)

Toque em **Fazer vídeo** ou fale "Jarvis, faz um vídeo de um robô na praia".
Modelos de pesos abertos via Inference Providers (roteamento fal-ai):
Wan 2.2 5B, LTX-Video, HunyuanVideo e CogVideoX. O trabalho é assíncrono:
o Jarvis envia, acompanha a fila e mostra o vídeo na tela quando fica pronto.

Configuração na Vercel (Production), sem colar segredo no chat nem no código:

- `HF_TOKEN`: token fine-grained do Hugging Face com permissão
  **Make calls to Inference Providers**.
- `APP_PIN`: já usado na escrita do GitHub; gerar vídeo exige o PIN,
  porque cada vídeo consome créditos.

⚠️ Conta gratuita do Hugging Face não mantém créditos mensais de inferência:
é preciso comprar créditos ou assinar PRO. Sem créditos, use os links de
Spaces públicos na tela de vídeo (grátis, com fila e limites do site).
