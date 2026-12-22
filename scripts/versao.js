// coloca o número da versão dentro do app (pra ele avisar quando sair uma nova)
require("fs").writeFileSync(require("path").join(__dirname, "..", "www", "versao.js"), `window.DARK_VERSAO = ${Number(process.env.GITHUB_RUN_NUMBER) || 0};\n`);
