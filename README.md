# PhotoSwipe

App web para arrumar as fotos de um casamento e partilhá-las com os convidados. Carregam-se as fotos, cada uma recebe uma ou mais categorias com as teclas 1 a 4, e os convidados abrem um link com as fotos que podem ver.

Em produção: <https://wedding-photos-iota-ten.vercel.app>

## O que faz

- **Álbuns** com nome em português e em inglês e até quatro categorias por álbum (emoji e nome). Uma categoria pode ficar escondida.
- **Carregar**: largar fotos ou um `.zip`; fotos com um nome que já existe no álbum são ignoradas; fotos acima de 9 MB são comprimidas no browser antes de subir para o Cloudinary.
- **Classificar**: uma foto de cada vez, setas ou arrastar para mudar, teclas 1 a 4 para as categorias. Há um modo só com as fotos ainda sem categoria.
- **Visibilidade**: uma foto aparece aos convidados quando tem pelo menos uma categoria que não está escondida. Sem categoria, fica privada.
- **Partilhar**: um link principal com todas as fotos visíveis e outros links só com algumas categorias.
- **Galeria pública** (sem login), em português ou inglês: favoritas guardadas no dispositivo, download de uma foto, das favoritas ou de todas num `.zip`.
- **Reconhecimento de caras** opcional por álbum, todo no browser: as caras parecidas aparecem em grupos, dá-se o nome uma vez e a pessoa fica marcada em todas as fotos onde é reconhecida. Também se dão nomes às caras enquanto se classifica, e o álbum filtra por pessoa.

## Tecnologia

| Parte | Escolha |
|---|---|
| Interface | Angular 21 (componentes standalone, signals, `@if`/`@for`) |
| Login | Firebase Authentication (email e palavra-passe) |
| Dados | Cloud Firestore |
| Imagens | Cloudinary (upload unsigned a partir do browser) |
| Caras | ONNX Runtime Web num Web Worker, modelos YuNet e SFace do OpenCV Zoo em `public/models/opencv/` |
| Alojamento | Vercel (deploy a cada push no `main`) |
| Testes | Vitest via `ng test` |

## Correr localmente

Precisa de Node 20 ou mais recente.

```bash
npm ci --legacy-peer-deps
npm start
```

Abre <http://localhost:4200>. O `--legacy-peer-deps` é necessário: com o npm 11, o `npm ci` sem esta opção falha a resolver as dependências.

Outros comandos:

```bash
npm run build   # build de produção em dist/photo-swipe/browser
npm test        # testes unitários
```

## Usar com o teu próprio Firebase e Cloudinary

A configuração está em `src/environments/environment.ts` e `environment.prod.ts`. São valores de cliente web: vão no JavaScript que o browser descarrega, por isso não são segredos. A segurança vem das regras do Firestore.

1. **Firebase**: cria um projeto, ativa Authentication com email e palavra-passe e cria a base Firestore. Regista uma app web e copia a configuração para os dois ficheiros de ambiente.
2. **Regras e índices**: `npx firebase-tools deploy --only firestore` publica `firestore.rules` e `firestore.indexes.json`.
3. **Cloudinary**: cria uma conta e um *upload preset* em modo *Unsigned*. Põe o `cloudName` e o `uploadPreset` nos ficheiros de ambiente.
4. **Vercel** (opcional): importa o repositório. O `vercel.json` já define a instalação, a pasta de saída e o rewrite para a SPA.

## Estrutura

```
src/
├── app/
│   ├── core/
│   │   ├── guards/auth.guard.ts           # rotas só para quem tem sessão
│   │   └── services/                      # auth, fotos e álbuns, pessoas, caras
│   ├── features/
│   │   ├── login/                         # entrar, criar conta, recuperar palavra-passe
│   │   ├── dashboard/                     # lista de álbuns, nomes, categorias
│   │   ├── album-detail/                  # grelha, filtros, seleção em lote, lightbox
│   │   ├── upload/                        # carregar fotos e .zip
│   │   ├── swipe/                         # Classificar
│   │   ├── people/                        # pessoas e caras de referência
│   │   └── gallery/                       # galeria pública dos convidados
│   └── shared/
│       ├── components/                    # topbar, dialog, menu, icon, share-link-modal, lightbox-image
│       ├── pipes/cloudinary.pipe.ts       # tamanhos das imagens no Cloudinary
│       └── utils/
├── environments/                          # configuração Firebase e Cloudinary
└── styles.scss                            # tokens e componentes globais do design
firestore.rules                            # regras de segurança do Firestore
firestore.indexes.json                     # índices compostos
vercel.json                                # build e rewrites no Vercel
```

## Rotas

| Rota | Página |
|---|---|
| `/login` | Entrar ou criar conta |
| `/dashboard` | Álbuns |
| `/album/:albumId` | Fotos de um álbum |
| `/upload/:albumId` | Carregar fotos |
| `/swipe/:albumId` | Classificar |
| `/people/:albumId` | Pessoas |
| `/gallery/:token` | Galeria pública, sem login |

## Reconhecimento de caras

Corre num Web Worker (`src/app/core/faces/face.worker.ts`), por isso a página não bloqueia enquanto analisa.

1. **Deteção**: o YuNet procura caras e cinco pontos (olhos, nariz, cantos da boca). Este modelo só aceita 640×640, por isso cada foto é analisada inteira e em quatro recortes sobrepostos, para encontrar caras pequenas em fotos de grupo.
2. **Identidade**: cada cara é alinhada pelos cinco pontos e o SFace transforma-a num vetor de 128 números. Duas caras são da mesma pessoa quando a semelhança (cosseno) entre os vetores é de pelo menos 0,363; a partir de 0,5 a etiqueta é posta sem perguntar.
3. **Cache**: cada foto é analisada uma só vez e o resultado fica no IndexedDB deste browser. Noutro computador, as fotos voltam a ser analisadas.
4. **Pessoas**: no Firestore só ficam os nomes, alguns vetores de referência por pessoa e as etiquetas das fotos. Reconhecer as pessoas de novo, depois de dar um nome, são só contas sobre a cache e demora segundos.

Num portátil recente, a análise leva cerca de meio segundo por foto, contando com o download.

Modelos: [YuNet](https://huggingface.co/opencv/face_detection_yunet) (MIT) e [SFace](https://huggingface.co/opencv/face_recognition_sface) (Apache 2.0); as licenças estão ao lado dos ficheiros.

## Design

Uma só linguagem visual em `src/styles.scss`:

- **Cores**: papel `#f3f4f0`, tinta `#17203a`, azul de azulejo `#1f4bb8`, coração `#d23f68`.
- **Letras**: Gloock nos títulos e Schibsted Grotesk na interface.
- **Medidas**: um só raio (8px) e controlos com 40px de altura.
- **Modo escuro**: Classificar e o lightbox usam `.theme-dark`, que redefine os mesmos tokens.
- **Ícones**: o tamanho e a cor dos SVG de `app-icon` mudam-se com as variáveis `--icon`, `--icon-color` e `--icon-fill`.
