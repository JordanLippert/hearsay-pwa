# hearsay-pwa

[🇺🇸 English](README.md) | 🇧🇷 Português

Reconhecimento de voz e correspondência de comandos de voz 100% client-side para PWAs — sem depender da API nativa `SpeechRecognition`, funciona igual no Safari iOS, Chrome Android e desktop.

## Pacote

Um pacote só, `hearsay-pwa`, com duas entradas:

- `hearsay-pwa` — `VoiceSession` agnóstica de framework (o ciclo inteiro gravar → transcrever → reconhecer), mais o gravador, o motor de transcrição Whisper e o matcher de comandos que ela usa.
- `hearsay-pwa/react` — hook `useVoiceCommand` + `<VoiceButton />` headless. React é peer dependency opcional: apps que não usam essa entrada não precisam dele.

## Início rápido (React)

```tsx
import { useVoiceCommand, VoiceButton } from "hearsay-pwa/react";

function ShoppingList() {
  const { start, stop, status, result, error } = useVoiceCommand({
    intents: [
      { intent: "add_item", patterns: ["adicionar {item}", "add {item}"] },
      { intent: "remove_item", patterns: ["remover {item}", "remove {item}"] },
    ],
  });

  return (
    <>
      <VoiceButton mode="press-release" onStart={start} onStop={stop}>
        {status === "loading-model" ? "Carregando…" : status === "recording" ? "Gravando…" : "Segure para falar"}
      </VoiceButton>
      {error && <p role="alert">{error.message}</p>}
    </>
  );
}
```

### Valores de status

`status` é um de `"idle" | "loading-model" | "recording" | "transcribing" | "done"`. A primeira chamada de `start()` baixa/inicializa o modelo (pode levar 10–60s+ com cache frio; o próprio `@huggingface/transformers` só é baixado nessa hora, então os bundlers o deixam fora do bundle inicial do app sem nenhuma configuração) antes do microfone abrir — `"loading-model"` cobre essa janela pra UI mostrar um estado distinto em vez de um falso "gravando". Chamar `stop()`/`cancel()` durante `"loading-model"` é seguro: o status volta para `"idle"` na hora, um `console.warn` é logado e o mic nunca abre depois que o carregamento termina. O mesmo vale para `stop()` enquanto o mic ainda está abrindo (ex.: o pedido de permissão está na tela): nada foi gravado, então a tentativa é descartada e o mic fecha assim que abre. `cancel()` também descarta uma gravação ou transcrição em andamento.

### Como os comandos são reconhecidos

Os `patterns` de cada intent são testados na ordem em que foram declarados, e o primeiro que casar vence. Um placeholder `{nome}` captura o texto em `params.nome`.

- Maiúsculas e acentos são ignorados dos dois lados: o pattern `proxima musica` casa com "Próxima música".
- Espaços e pontuação de frase (`. , ; : ! ? ¿ ¡ …` e travessões) no começo e no fim são ignorados, no pattern também: "Adicionar três maçãs." casa com `adicionar {item}` com `item: "três maçãs"`. O resto é mantido, no meio e nas bordas: "adicionar arroz, feijão" dá `item: "arroz, feijão"`, e "volume 50%" dá `"50%"`.
- Os params são recortados da transcrição original, então mantêm os acentos e as maiúsculas dela.
- `text` é sempre a transcrição crua. Uma transcrição só com pontuação vira `no_speech`.
- Não há reconhecimento aproximado: uma palavra que o Whisper ouvir diferente não casa.

### Só o texto transcrito, sem correspondência de intents

Se você já tem sua própria lógica de parsing de comandos e não precisa do `CommandMatcher`, passe `intents: []` — todo resultado volta como `{ status: "no_match", text }` (ou `"no_speech"` pra silêncio), e `.text` continua com a transcrição bruta.

### Tamanho do modelo

`model` usa `onnx-community/whisper-tiny` por padrão, o build mais leve do Whisper, já que essa lib é pensada pra download mobile/PWA. Passe um modelo maior (ex: `onnx-community/whisper-base`) se precisar de mais precisão e puder pagar o download extra.

### Retorno de `useVoiceCommand`

| Campo | Descrição |
|---|---|
| `start()`, `stop()`, `cancel()` | Controlam o ciclo de vida da gravação. |
| `status` | Ver [Valores de status](#valores-de-status). |
| `result` | `VoiceResult` do `CommandMatcher` quando `status` é `"done"`. |
| `error` | `MicPermissionError \| ModelLoadError \| Error \| null`. |
| `loadProgress` | Progresso do download/init do modelo (`{ status, progress? }`), `null` antes do primeiro `start()` ou preload. |
| `level` | Amplitude do mic ao vivo (`0`-`1`), atualizada continuamente enquanto `"recording"` — use pra bolha/onda animada. |
| `waveform` | Barras de tamanho fixo (`0`-`1`) resumindo a gravação inteira, setado quando `"done"`; `null` se o decode falhar (nunca bloqueia a transcrição). Quantidade de barras via opção `waveformBars` (padrão `50`). |
| `stopReason` | Por que a gravação terminou: `"user"` (`stop()`), `"max-duration"` (ver `maxDurationMs`) ou `"silence"` (ver `silenceTimeoutMs`). `null` até a gravação parar, depois de `cancel()` e de novo no `start()`. Use para avisar o usuário, ex.: "gravação cortada em 30 s". |
| `audioBlob` | O `Blob` gravado, no formato que o navegador gravou (`audio/webm` no Chrome, `audio/mp4` no Safari: leia `audioBlob.type`), setado quando `"done"` — a lib não controla playback; ligue num `<audio>` você mesmo se precisar. |

### Modos do `VoiceButton`

- `mode="press-release"` — `onStart`/`onStop` disparam no press/release.
- `mode="press-drag-lock"` — arrastar o ponteiro pra cima passando `lockThreshold` px (padrão `80`) trava a gravação ao soltar; `onLockChange?.(true)` dispara uma vez, e a UI de região de trava do próprio consumidor fica responsável por chamar `stop()` pra encerrar (não tem caminho de destravar embutido).

O `VoiceButton` renderiza um `<button type="button">` simples e repassa toda prop nativa de botão (`aria-label`, `disabled`, `id`, `data-*`...). Seus próprios handlers de pointer, teclado e `onContextMenu` rodam antes dos dele. Enquanto `disabled`, ele nunca chama `onStart`, e desabilitar durante um toque segurado encerra o toque com `onStop`.

Em tela de toque ele vem com `touch-action: none`, `user-select: none` (e `-webkit-user-select`) e `-webkit-touch-callout: none`, e cancela o evento `contextmenu`: arrastar pra cima pra travar não rola a página (o que cancelaria a gravação), e o toque longo não seleciona texto nem abre o menu de callout do iOS. Seu `style` é mesclado por cima desses padrões.

### Opções

`useVoiceCommand` recebe as mesmas opções que `VoiceSession`, mais `preload`:

| Opção | Descrição |
|---|---|
| `intents` | `IntentDefinition[]`. Pode mudar entre renders; o valor mais recente vale para o próximo reconhecimento. |
| `model`, `language` | Id do modelo Whisper e idioma falado (o Whisper não detecta sozinho). |
| `waveformBars` | Quantidade de barras de `waveform` (padrão `50`). |
| `preload` | Só no hook. `true` começa a carregar o modelo assim que o componente monta, para o primeiro `start()` começar mais rápido (ver [Carregando o modelo antes](#carregando-o-modelo-antes)). Padrão `false`. |
| `maxDurationMs` | A gravação para sozinha depois desse tempo, contado de quando o microfone abre, e é transcrita como se `stop()` tivesse sido chamado, com `stopReason: "max-duration"`. Padrão `30000`: o Whisper só ouve os primeiros 30 s de áudio, então o resto seria cortado sem aviso. `Infinity` desliga o limite. |
| `silenceTimeoutMs` | Modo mãos-livres, desligado por padrão: depois que o usuário falou, a gravação para sozinha após esse tanto de ms abaixo de `silenceThreshold`, com `stopReason: "silence"`. Silêncio antes da primeira palavra nunca para a gravação, então quem demora a começar não é cortado. |
| `silenceThreshold` | Nível do microfone (`0`-`1`) acima do qual o usuário conta como falando. Padrão `0.02`: no demo, o silêncio mediu 0,005-0,011 e a fala 0,03-0,4. Aumente em lugares barulhentos. |
| `audioConstraints` | [`MediaTrackConstraints`](https://developer.mozilla.org/pt-BR/docs/Web/API/MediaTrackConstraints) do microfone. Por padrão o microfone abre com `echoCancellation`, `noiseSuppression` e `autoGainControl` ligados e `channelCount: 1`; esta opção substitui esses padrões por inteiro (ex.: só `{ deviceId: "..." }` desliga todos). Comparado por valor, então objeto inline funciona; um valor diferente cria uma sessão nova. Ignorado quando `recorder` é passado. O `AudioRecorder` também aceita: `new AudioRecorder({ audioConstraints })`. |
| `recorder`, `transcriber`, `computeWaveform` | Substituem o `AudioRecorder`, o `TranscriptionEngine` ou o `computeWaveform` embutidos pelos seus, como um [transcriber em worker](#transcrevendo-num-web-worker). Passe instâncias estáveis: no `useVoiceCommand`, mudar qualquer opção que não seja `intents` cria uma sessão nova. |

### Comandos mãos-livres

Um toque para começar; a gravação termina quando o usuário para de falar:

```tsx
function HandsFree({ intents }: { intents: IntentDefinition[] }) {
  const { start, status, stopReason } = useVoiceCommand({
    intents,
    silenceTimeoutMs: 1500, // para 1,5 s depois que o usuário fica em silêncio
    maxDurationMs: 10_000, // e nunca grava mais que 10 s
  });
  const busy = status !== "idle" && status !== "done";

  return (
    <>
      <button onClick={start} disabled={busy}>Falar</button>
      {stopReason === "max-duration" && <p>Gravação cortada em 10 s.</p>}
    </>
  );
}
```

A parada por silêncio lê o nível do microfone que o `AudioRecorder` reporta via Web Audio. Onde isso não está disponível o nível fica em 0, nada conta como fala, e só o `maxDurationMs` encerra a gravação.

### Carregando o modelo antes

O primeiro `start()` espera o modelo, o que pode levar um minuto numa conexão lenta. Comece esse carregamento antes, para o usuário não esperar quando apertar o botão pela primeira vez:

- **Quando a tela de voz abre**: passe `preload: true` para o `useVoiceCommand`, ou chame `session.preload()`. O progresso aparece em `loadProgress` enquanto o status continua `"idle"`, um `start()` feito nesse meio-tempo espera o mesmo carregamento, e um carregamento que falha preenche `error` e é tentado de novo pelo próximo `start()`.
- **Na abertura do app, ainda sem UI de voz**: carregue um `TranscriptionEngine` com o mesmo `model`. Os modelos carregados são compartilhados por todo engine da página, então as sessões criadas depois já o encontram pronto:

  ```ts
  import { TranscriptionEngine } from "hearsay-pwa";

  // Mesmo id de modelo das suas sessões (o padrão é onnx-community/whisper-tiny).
  void new TranscriptionEngine().load();
  ```

Depois de baixados, os arquivos do modelo ficam no [Cache Storage](https://developer.mozilla.org/pt-BR/docs/Web/API/Cache) do navegador, então as próximas visitas os leem do disco. Mesmo assim o navegador pode removê-los quando falta espaço. Para pedir que ele os mantenha, solicite armazenamento persistente pelo seu app, num momento que faça sentido para o usuário (alguns navegadores mostram um aviso; o hearsay-pwa nunca chama isso por você):

```ts
if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
  await navigator.storage.persist(); // resolve para true se o navegador aceitou
}
```

### Transcrevendo num Web Worker

Por padrão o Whisper roda na thread principal da página, e carregá-lo ou rodá-lo pode congelar a UI. Na demo, no Chrome de desktop, o frame mais longo levou 861 ms durante a carga do modelo e 263 ms durante a transcrição; com um worker, 32 ms e 35 ms. Em celulares é pior. Para tirar o Whisper da thread principal:

1. Adicione um módulo de worker ao seu app. É uma linha:

   ```ts
   // src/voice.worker.ts
   import "hearsay-pwa/worker";
   ```

2. Crie o worker e um transcriber uma vez, fora dos componentes, e passe-o como `transcriber`. O modelo e o idioma vão para o `createWorkerTranscriber`:

   ```tsx
   import { createWorkerTranscriber } from "hearsay-pwa";
   import { useVoiceCommand } from "hearsay-pwa/react";

   const transcriber = createWorkerTranscriber(
     new Worker(new URL("./voice.worker.ts", import.meta.url), { type: "module" }),
     { language: "portuguese" },
   );

   function VoiceScreen() {
     const voice = useVoiceCommand({ transcriber, intents, preload: true });
     // ...
   }
   ```

3. Com Vite, gere os workers como módulos ES: o worker carrega o `@huggingface/transformers` sob demanda, o que o formato padrão de worker do Vite (`"iife"`) não consegue dividir.

   ```ts
   // vite.config.ts
   export default defineConfig({ worker: { format: "es" } });
   ```

O arquivo do worker fica no seu app, não no hearsay-pwa, porque os bundlers geram um worker quando encontram `new Worker(new URL("./arquivo", import.meta.url))` no seu código; um worker iniciado de dentro de um pacote em `node_modules` não é detectado de forma confiável. A biblioteca fornece o código, e o seu arquivo de uma linha deixa o seu bundler gerá-lo.

Progresso, resultados e erros se comportam como no engine embutido (uma carga que falha continua sendo um `ModelLoadError`). A gravação é decodificada na página, já que workers não têm Web Audio, e as amostras são transferidas para o worker. Vários transcribers podem compartilhar um worker, por exemplo um por idioma, e com ele os modelos que ele carregou. Os modelos carregados no worker vivem lá: para aquecer um na abertura do app, chame `transcriber.load()` em vez de carregar um `TranscriptionEngine` na página, e para liberá-lo, encerre o worker.

## Sem React: `VoiceSession`

A entrada `hearsay-pwa` expõe o mesmo ciclo como um objeto agnóstico de framework, então Vue, Svelte ou DOM puro podem usá-lo direto:

```ts
import { VoiceSession } from "hearsay-pwa";

const session = new VoiceSession({
  language: "portuguese",
  intents: [{ intent: "add_item", patterns: ["adicionar {item}"] }],
});

session.subscribe(() => {
  const { status, result, error, level } = session.getState();
  render(status, result, error, level);
});

button.onpointerdown = () => session.start();
button.onpointerup = () => session.stop();

// Quando a UI sair de cena: libera o mic e remove os listeners.
session.dispose();
```

`getState()` devolve os campos listados em [Retorno de `useVoiceCommand`](#retorno-de-usevoicecommand) (tudo menos os três métodos), como um objeto novo a cada mudança. `dispose()` não libera o modelo: todo `TranscriptionEngine` da página compartilha os modelos carregados pelo id do modelo, então a próxima sessão com o mesmo `model` (outra tela de voz, ou um remount) começa sem carregá-lo de novo. Para liberá-lo, chame `unloadModel(model)` (ou `dispose()` num `TranscriptionEngine`, que faz o mesmo); toda sessão que usa esse modelo o carrega de novo no próximo `start()`.

## Instalação (ainda sem registro no npm)

O pacote ainda não é publicado no npm — releases são só tags do git + GitHub Releases (ver [CONTRIBUTING.md](CONTRIBUTING.md)). `bun add github:JordanLippert/hearsay-pwa` (ou equivalente npm/yarn/pnpm) não funciona: instaladores de Git sempre puxam o `package.json` da **raiz do repo**, que é `private` e não é um pacote utilizável sozinho — não existe como apontar pra subpasta `packages/hearsay-pwa`.

O jeito suportado de consumir (testado e confirmado funcionando com Bun): clone esse repo como sibling/submodule do seu projeto, e adicione o `packages/*` dele no **seu próprio** array `workspaces`, pra `hearsay-pwa` virar membro real do seu workspace Bun.

```jsonc
// seu-app/package.json (raiz)
{
  "name": "seu-app",
  "workspaces": ["app", "vendor/hearsay-pwa/packages/*"]
}
```

```bash
git submodule add https://github.com/JordanLippert/hearsay-pwa.git vendor/hearsay-pwa
# ou: git clone https://github.com/JordanLippert/hearsay-pwa.git vendor/hearsay-pwa
```

```jsonc
// app/package.json
{
  "dependencies": { "hearsay-pwa": "workspace:*" }
}
```

Aí `bun install` na sua raiz — o Bun resolve `hearsay-pwa` como membro do workspace, sem nenhum registro npm envolvido.

O pacote resolve para a pasta compilada `dist/`, que não vai pro git. Compile uma vez depois de clonar, e de novo a cada atualização:

```bash
cd vendor/hearsay-pwa && bun install && bun run build
```

Puxar uma tag nova no submodule, recompilar e rodar `bun install` de novo na sua raiz já pega a atualização.

Isso exige que seu projeto use Bun (ou outro gerenciador com workspaces configurado igual) — npm/yarn/pnpm workspaces devem funcionar de forma análoga, mas só o caminho com Bun acima foi testado contra esse repo.

## Desenvolvimento

```bash
bun install
bun test packages
bun run build   # compila packages/hearsay-pwa para dist/
```

## Licença

[MIT](LICENSE)
