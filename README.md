# App do Dark 📱

App Android do **DARKWEAVER** (bot do Discord): painel, chat com o Dark (texto e áudio), música e controle do servidor.

## Baixar
Vai em **Releases** (lado direito da página) → baixa o `Dark.apk` → instala.

## Conectar
1. No Discord, manda `!app` (só o criador do Dark consegue).
2. O Dark manda um código no privado. Cola no app.

## Como funciona
O bot roda com 256 MB na Square Cloud (site precisa de 512 MB), então o app e o bot conversam por um
"correio" público grátis ([ntfy.sh](https://ntfy.sh)). Tudo vai **criptografado (AES-256-GCM)** com a chave do código
de pareamento — quem achar o tópico não consegue ler nem mandar comando. Se o código vazar: `!app novo` troca a chave.

O APK é montado sozinho pelo GitHub Actions a cada mudança (aba **Actions**).
