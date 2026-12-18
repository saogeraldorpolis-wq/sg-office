/* SG Folha — consolida PDF de relação de FGTS por competência, no navegador. */
const $ = s => document.querySelector(s);
const ARQ = []; // {empresa, comps: Map, linhas, filial}
const PL = { valor: +localStorage.getItem('sgf_pl_valor') || 0,
             ativo: localStorage.getItem('sgf_pl_ativo') === '1' };

const num = s => parseFloat(String(s).replace(/\./g, '').replace(',', '.')) || 0;
const fmt = v => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mesKey = m => { const [mm, aa] = m.split('/'); return +aa * 12 + +mm; };

/* ---------------- parser ---------------- */
// linha reconstruída: "DEPARTAMENTO 000019 Nome Sobrenome Base FGTS 09/2025 1.586,31 8,00 126,90"
// ou "... Base FGTS 13º Salário 11/2025 793,16 8,00 63,45"
const RX_FIM = /(\d{2}\/\d{4})\s+([\d.]+,\d{2})\s+([\d.]+,\d{2})\s+([\d.]+,\d{2})\s*$/;

async function linhasDoPdf(pdfjsDoc) {
    const saida = [];
    for (let p = 1; p <= pdfjsDoc.numPages; p++) {
        const pg = await pdfjsDoc.getPage(p);
        const tc = await pg.getTextContent();
        const itens = tc.items.filter(it => it.str.trim())
            .map(it => ({ x: it.transform[4], y: it.transform[5], t: it.str }));
        itens.sort((a, b) => a.y - b.y || a.x - b.x);
        let cur = null;
        for (const it of itens) {
            if (!cur || Math.abs(it.y - cur.y) > 2.5) {
                cur = { y: it.y, partes: [] };
                saida.push(cur);
            }
            cur.partes.push(it);
        }
    }
    return saida.map(l => l.partes.map(p => p.t).join(' ').replace(/\s+/g, ' ').trim());
}

function empresaDoDoc(linhas) {
    // razão social = linha em CAIXA ALTA sem dígitos/barras que se REPETE nas
    // páginas (cabeçalho do relatório). Ignora rodapé, datas e títulos.
    const freq = {};
    for (const l of linhas)
        if (/^[A-ZÀ-Ú0-9 .,&'()-]{5,}$/.test(l) && !/[/\d]|Mastermaq|CENTRO|C.DIGO|NOME|TIPO|M.S|FGTS|AL.QUOTA|VALOR|DEPARTAMENTO/i.test(l))
            freq[l.trim()] = (freq[l.trim()] || 0) + 1;
    const best = Object.entries(freq).sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : '';
}

function parseArquivo(linhas) {
    const comps = new Map(); // 'MM/AAAA' -> {funcs:Set, base, fgts, b13, f13}
    let lidas = 0;
    for (const l of linhas) {
        const m = l.match(RX_FIM);
        if (!m) continue;
        if (!/fgts/i.test(l)) continue;           // só linhas da relação de FGTS
        const [, mes, baseS, , fgtsS] = m;
        const treze = /13\s*º|13o|13º/i.test(l);
        if (!comps.has(mes)) comps.set(mes, { funcs: new Set(), base: 0, fgts: 0, b13: 0, f13: 0 });
        const c = comps.get(mes);
        const base = num(baseS), fgts = num(fgtsS);
        const nome = l.slice(0, l.search(RX_FIM));
        const nm = nome.match(/\b(.{4,}?)\s+(?:Base FGTS|$)/i);
        if (nm) c.funcs.add(nm[1].trim().toUpperCase());
        if (treze) { c.b13 += base; c.f13 += fgts; }
        else { c.base += base; c.fgts += fgts; }
        lidas++;
    }
    return { comps, lidas };
}

async function processar(file) {
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    const linhas = await linhasDoPdf(pdf);
    const { comps, lidas } = parseArquivo(linhas);
    if (!lidas) throw new Error('Nenhuma linha de FGTS reconhecida — confira se o PDF é a "Relação de Contribuição de FGTS".');
    return { empresa: empresaDoDoc(linhas), comps, lidas,
             arquivo: file.name, filial: file._filial === true };
}

/* ---------------- render ---------------- */
const tot = (a, b) => ({ funcs: new Set([...(a?.funcs || []), ...(b?.funcs || [])]),
    base: (a?.base || 0) + (b?.base || 0), fgts: (a?.fgts || 0) + (b?.fgts || 0),
    b13: (a?.b13 || 0) + (b?.b13 || 0), f13: (a?.f13 || 0) + (b?.f13 || 0) });

function tabela(compMap) {
    const meses = [...compMap.keys()].sort((a, b) => mesKey(a) - mesKey(b));
    const pl = PL.ativo && PL.valor > 0 ? PL.valor : 0;
    const inss = pl * 0.11;
    const colPL = pl ? '<th class="n pl">Pró-labore</th><th class="n pl">INSS 11%</th>' : '';
    let T = { funcs: new Set(), base: 0, fgts: 0, b13: 0, f13: 0 }, totPL = 0, totINSS = 0;
    const linhasHtml = meses.map(m => {
        const c = compMap.get(m); T = tot(T, c);
        const base = c.base + c.b13, fgts = c.fgts + c.f13;
        totPL += pl; totINSS += inss;
        const tem13 = (c.b13 || c.f13) ? ' <span class="tag13">c/ 13º</span>' : '';
        return `<tr><td><b>${esc(m)}</b>${tem13}</td><td class="n">${c.funcs.size || '—'}</td>
            <td class="n">${fmt(base)}</td>${pl ? `<td class="n pl">${fmt(pl)}</td><td class="n pl">${fmt(inss)}</td>` : ''}
            <td class="n">${fmt(fgts)}</td>
            <td class="n"><b>${fmt(base + fgts + pl + inss)}</b></td></tr>`;
    }).join('');
    const custoGeral = T.base + T.fgts + T.b13 + T.f13 + totPL + totINSS;
    return `<table><thead><tr><th>Competência</th><th class="n">Funcionários</th>
        <th class="n">Remuneração</th>${colPL}<th class="n">FGTS</th><th class="n">Custo total</th></tr></thead>
        <tbody>${linhasHtml}
        <tr class="tot"><td>TOTAL</td><td class="n">${T.funcs.size}</td>
            <td class="n">${fmt(T.base + T.b13)}</td>${pl ? `<td class="n pl">${fmt(totPL)}</td><td class="n pl">${fmt(totINSS)}</td>` : ''}
            <td class="n">${fmt(T.fgts + T.f13)}</td>
            <td class="n">${fmt(custoGeral)}</td></tr></tbody></table>
        <p class="mut" style="margin-top:.5rem">Meses marcados <span class="tag13">c/ 13º</span> já incluem as parcelas de 13º salário somadas na competência.
        "Remuneração" = base de cálculo do FGTS (tributável). Custo = remuneração + FGTS${pl ? ' + pró-labore + INSS' : ''}.
        ${pl ? `Pró-labore de ${fmt(pl)}/mês somado a cada competência, mais INSS de 11% (${fmt(inss)}/mês). Sem FGTS sobre pró-labore.` : ''}</p>`;
}

function render() {
    const el = $('#resultados');
    el.innerHTML = '';
    const tem = ARQ.length > 0;
    $('#btn-csv').disabled = $('#btn-print').disabled = $('#btn-limpar').disabled = !tem;
    if (!tem) { $('#status').textContent = ''; return; }

    // cabeçalho do documento impresso
    const nomes = [...new Set(ARQ.map(a => a.empresa || a.arquivo))];
    $('#ph-empresa').textContent = nomes.join('  ·  ');
    $('#ph-data').textContent = new Date().toLocaleString('pt-BR');

    // consolidado global
    if (ARQ.length > 1) {
        const global = new Map();
        for (const a of ARQ) for (const [m, c] of a.comps)
            global.set(m, tot(global.get(m) || {funcs:new Set(),base:0,fgts:0,b13:0,f13:0}, c));
        el.insertAdjacentHTML('beforeend', `<div class="card">
            <h2><i class="fa-solid fa-layer-group"></i> Total consolidado — ${ARQ.length} arquivo(s)</h2>
            <div class="sub">Soma de todas as empresas carregadas, por competência.</div>
            ${tabela(global)}</div>`);
    }
    for (const a of ARQ) {
        el.insertAdjacentHTML('beforeend', `<div class="card">
            <div class="empresa-t">${esc(a.empresa || a.arquivo)} ${a.filial ? '<span class="tag">filial</span>' : '<span class="tag">matriz</span>'}</div>
            <div class="sub">${a.lidas} linha(s) lida(s) · ${a.comps.size} competência(s) · ${esc(a.arquivo)}</div>
            ${tabela(a.comps)}</div>`);
    }
    $('#status').textContent = `${ARQ.length} arquivo(s) carregado(s).`;
}

/* ---------------- IO ---------------- */
async function processarLista(files) {
    const st = $('#status');
    for (const f of files) {
        st.textContent = `Lendo ${f.name}…`;
        try {
            const r = await processar(f);
            // se a mesma empresa+arquivo já foi carregado, substitui
            const i = ARQ.findIndex(a => a.arquivo === f.name);
            if (i >= 0) ARQ[i] = r; else ARQ.push(r);
        } catch (e) { alert(`Erro em ${f.name}: ${e.message}`); }
    }
    st.textContent = '';
    render();
}

const drop = $('#drop'), inp = $('#file');
drop.onclick = () => inp.click();
inp.onchange = () => { processarLista([...inp.files]); inp.value = ''; };
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); processarLista([...e.dataTransfer.files].filter(f => /\.pdf$/i.test(f.name))); };

/* segundo drop — filial (liberado pelo checkbox); arquivos unificam no consolidado */
const drop2 = $('#drop2'), inp2 = $('#file2'), chkFilial = $('#chk-filial');
chkFilial.checked = ARQ.some(a => a.filial);
$('#chk-filial').onchange = () => {
    drop2.classList.toggle('hid', !chkFilial.checked);
    if (chkFilial.checked) inp2.click();
};
drop2.onclick = () => inp2.click();
const marcaFilial = fs => fs.forEach(f => f._filial = true) || fs;
inp2.onchange = () => { processarLista(marcaFilial([...inp2.files])); inp2.value = ''; };
drop2.ondragover = e => { e.preventDefault(); drop2.classList.add('over'); };
drop2.ondragleave = () => drop2.classList.remove('over');
drop2.ondrop = e => { e.preventDefault(); drop2.classList.remove('over');
    processarLista(marcaFilial([...e.dataTransfer.files].filter(f => /\.pdf$/i.test(f.name)))); };

/* pró-labore — valor fixo mensal somado à remuneração de cada competência */
const chkPL = $('#chk-pl'), plWrap = $('#pl-wrap'), plInp = $('#pl-valor');
chkPL.checked = PL.ativo;
plInp.value = PL.valor ? fmt(PL.valor) : '';
plWrap.classList.toggle('hid', !PL.ativo);
chkPL.onchange = () => {
    PL.ativo = chkPL.checked;
    localStorage.setItem('sgf_pl_ativo', PL.ativo ? '1' : '0');
    plWrap.classList.toggle('hid', !PL.ativo);
    if (PL.ativo) plInp.focus();
    render();
};
plInp.oninput = () => {
    PL.valor = num(plInp.value);
    localStorage.setItem('sgf_pl_valor', String(PL.valor));
    render();
};

function csvTudo() {
    const pl = PL.ativo && PL.valor > 0 ? PL.valor : 0;
    const inss = pl * 0.11;
    const linhas = [['empresa','filial','competencia','funcionarios','remuneracao','pro_labore','inss_prolabore','fgts','custo_total','rem13','fgts13']];
    for (const a of ARQ) for (const [m, c] of a.comps) linhas.push([a.empresa || a.arquivo, a.filial ? 'sim' : 'nao', m, c.funcs.size, c.base.toFixed(2), pl.toFixed(2), inss.toFixed(2), c.fgts.toFixed(2), (c.base+c.fgts+c.b13+c.f13+pl+inss).toFixed(2), c.b13.toFixed(2), c.f13.toFixed(2)]);
    const blob = new Blob(['﻿' + linhas.map(r => r.join(';')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'sg-folha-consolidado.csv'; a.click();
}

$('#btn-csv').onclick = csvTudo;
$('#btn-print').onclick = () => window.print();
$('#btn-limpar').onclick = () => { ARQ.length = 0; render(); };
render();
