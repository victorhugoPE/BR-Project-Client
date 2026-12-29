# Segundos nomes `.bin` para o que a Cloudflare não guarda pela extensão (texturas de personagens `.ktx2` e pacotes de cenário `.pack`).
# São ligações no mesmo disco: não ocupam espaço e não mexem nos originais. Rodar no servidor, na pasta cliente; imprime a versão, que vai
# no campo `nuvem` de `rs/dados/pacote/<perfil>.json`. Trocou uma textura ou um pacote? Rode de novo e publique a versão nova.
param([string]$Raiz = 'C:\Users\Administrator\Desktop\cliente')
$ErrorActionPreference = 'Stop'
Add-Type -Namespace cliente -Name Disco -MemberDefinition '[DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool CreateHardLink(string novo, string existente, IntPtr nada);'
$destino = "$Raiz\editor\world\rs\dados\nuvem"
$fontes = @(
  @{ de = "$Raiz\editor\characters\ktx2"; para = 'characters\ktx2'; fins = @('.ktx2') },
  @{ de = "$Raiz\assets\world"; para = 'scenes'; fins = @('.pack', '.pack.br', '.pack.gz') })
$linhas = New-Object System.Collections.Generic.List[string]; $feitos = 0; $prontos = 0
foreach ($f in $fontes) {
  foreach ($a in [IO.Directory]::EnumerateFiles($f.de, '*', 'AllDirectories')) {
    $fim = $f.fins | Where-Object { $a.EndsWith($_) } | Select-Object -First 1; if (!$fim) { continue }
    $rel = $a.Substring($f.de.Length + 1)
    # x.pack.br vira x.pack.bin.br: é o comprimido de x.pack.bin
    $nome = if ($fim -match '^(\.pack)(\.br|\.gz)$') { $rel.Substring(0, $rel.Length - $fim.Length) + $matches[1] + '.bin' + $matches[2] } else { "$rel.bin" }
    $novo = "$destino\$($f.para)\$nome"; $i = New-Object IO.FileInfo $a
    $linhas.Add("$($f.para)\$rel|$($i.Length)|$($i.LastWriteTimeUtc.Ticks)")
    $n = New-Object IO.FileInfo $novo
    if ($n.Exists -and $n.Length -eq $i.Length -and $n.LastWriteTimeUtc -eq $i.LastWriteTimeUtc) { $prontos++; continue }
    if ($n.Exists) { $n.Delete() }
    [void][IO.Directory]::CreateDirectory($n.DirectoryName)
    if (![cliente.Disco]::CreateHardLink($novo, $a, [IntPtr]::Zero)) { throw "nao ligou $novo" }
    $feitos++
  }
}
$linhas.Sort([StringComparer]::Ordinal)
$sha = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($linhas -join "`n"))
"feitos $feitos, ja prontos $prontos, versao $((($sha | ForEach-Object { $_.ToString('x2') }) -join '').Substring(0,12))"
