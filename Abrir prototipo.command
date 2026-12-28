#!/bin/zsh
cd -- "${0:A:h}"
if ! command -v node >/dev/null 2>&1; then
  print 'Para abrir o protótipo, instale o Node.js 22 ou superior.'
  read '?Pressione Enter para sair.'
  exit 1
fi
print 'Abra http://localhost:4173 no navegador. Mantenha esta janela aberta durante o teste.'
node scripts/serve.mjs
