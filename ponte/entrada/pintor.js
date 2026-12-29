// A parte da placa de vídeo do cenário de entrada: carrega cenas e desenha uma ou duas, em transição.
import CODIGO from './arvore.wgsl.js';

// A luz de cada período, por cima da imagem dele: raios de sol e o claro em volta do sol ou da lua.
const LUZ = {
  dia: { feixe: [1, .84, .54, 1.75], clarao: [1, .88, .62, .13], noite: 0 },
  tarde: { feixe: [1, .66, .30, 1.7], clarao: [1, .66, .32, .12], noite: 0 },
  noite: { feixe: [0, 0, 0, 0], clarao: [.62, .80, 1, .05], noite: 1 },
};

/** `arquivo(nome)`: o arquivo do cenário, em Blob. */
export async function abrirPintor(canvas, { arquivo, celular }) {
  const adaptador = await navigator.gpu.requestAdapter({ powerPreference: celular ? 'low-power' : 'high-performance' });
  if (!adaptador) return null;
  const placa = await adaptador.requestDevice(), formato = navigator.gpu.getPreferredCanvasFormat(), ctx = canvas.getContext('webgpu');
  if (!ctx) { placa.destroy(); return null; }
  ctx.configure({ device: placa, format: formato, alphaMode: 'premultiplied' });
  const V = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const forma = placa.createBindGroupLayout({ entries: [{ binding: 0, visibility: V, buffer: {} }, { binding: 1, visibility: V, sampler: {} }, ...[2, 3, 4, 5].map(b => ({ binding: b, visibility: V, texture: {} }))] });
  const modulo = placa.createShaderModule({ code: CODIGO }), layout = placa.createPipelineLayout({ bindGroupLayouts: [forma] });
  const por = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, blend = { color: por, alpha: por };
  const programa = (v, f, topology) => placa.createRenderPipelineAsync({ layout, vertex: { module: modulo, entryPoint: v }, fragment: { module: modulo, entryPoint: f, targets: [{ format: formato, blend }] }, primitive: { topology } });
  const [fundo, folhas, luzes] = await Promise.all([programa('vs_fundo', 'fs_fundo', 'triangle-list'), programa('vs_folha', 'fs_ponto', 'triangle-strip'), programa('vs_luz', 'fs_ponto', 'triangle-strip')]);
  const amostrador = placa.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
  const imagem = async n => createImageBitmap(await arquivo(n), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  // A cena leva versões menores de si: encolhida sem elas, a borda das folhas pontilha.
  const textura = async (b, niveis) => {
    const t = placa.createTexture({ size: [b.width, b.height], mipLevelCount: niveis, format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    for (let n = 0; n < niveis; n++) {
      const l = Math.max(1, b.width >> n), a = Math.max(1, b.height >> n), f = n ? await createImageBitmap(b, { resizeWidth: l, resizeHeight: a, resizeQuality: 'high' }) : b;
      placa.queue.copyExternalImageToTexture({ source: f }, { texture: t, mipLevel: n }, [l, a]); if (n) f.close();
    }
    b.close(); return t;
  };
  const dados = new Float32Array(56);

  return {
    perdida: placa.lost,
    /** `ficha`: a da cena já com as imagens do período (`doPeriodo`). */
    async carregar(ficha, periodo) {
      const fotos = await Promise.all([celular ? ficha.imagem_menor : ficha.imagem, ficha.mapa, ...ficha.feixes].map(imagem)), largura = fotos[0].width;
      const texturas = await Promise.all(fotos.map((f, i) => textura(f, i ? 1 : 4)));
      const uniforme = placa.createBuffer({ size: dados.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const grupo = placa.createBindGroup({ layout: forma, entries: [{ binding: 0, resource: { buffer: uniforme } }, { binding: 1, resource: amostrador }, ...texturas.map((t, i) => ({ binding: 2 + i, resource: t.createView() }))] });
      return { ficha, luz: LUZ[periodo], largura, uniforme, grupo, soltar() { for (const t of texturas) t.destroy(); uniforme.destroy(); } };
    },
    /** camadas: [{ cena, recorte, forca, mouse, vista, solta, pontos }], de trás para a frente. `vista`: outra câmera, na passagem;
     *  `solta` (0 a 1): por cima da outra, que aparece nas bordas e no que esta não via; `pontos: false`: sem folhas nem luzes, que a outra camada já desenha. */
    desenhar(camadas, tempo, dpr, noite) {
      const L = Math.max(1, Math.round(canvas.clientWidth * dpr)), A = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== L || canvas.height !== A) { canvas.width = L; canvas.height = A; }
      const e = placa.createCommandEncoder(), p = e.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      for (const { cena, recorte: r, forca, mouse, vista, solta = null, pontos = true } of camadas) {
        const c = cena.ficha.camera, v = vista ?? c;
        dados.set([...c.olho, c.tan, ...c.direita, cena.ficha.aspecto, ...c.cima, tempo, ...c.frente, forca, ...r, ...mouse, L / A, 1.6 / A * r[1], ...c.sol_na_imagem, Math.max(0, Math.log2(cena.largura * r[0] / L * v.tan / c.tan) - .2), 0,
          ...v.olho, v.tan, ...v.direita, vista ? 1 : 0, ...v.cima, solta === null ? 0 : 1, ...v.frente, solta ?? 0,
          ...cena.luz.feixe, ...cena.luz.clarao, cena.luz.noite, noite, 0, 0]);
        placa.queue.writeBuffer(cena.uniforme, 0, dados);
        p.setBindGroup(0, cena.grupo); p.setPipeline(fundo); p.draw(3);
        if (!pontos) continue;
        p.setPipeline(folhas); p.draw(4, celular ? 6 : 12); p.setPipeline(luzes); p.draw(4, Math.round((celular ? 34 : 72) * (1 + noite)));
      }
      p.end(); placa.queue.submit([e.finish()]);
    },
    fechar() { placa.destroy(); },
  };
}
