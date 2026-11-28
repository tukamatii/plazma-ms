var express = require('express');
var app = express();
app.disable('x-powered-by');
const ExcelJS = require('exceljs');
const basicAuth = require('express-basic-auth')
const puppeteer = require('puppeteer-core');
const path = require('path');
const port = process.env.PORT || 3001;
var fs = require('fs');

const authUser = process.env.BASIC_AUTH_USER;
const authPassword = process.env.BASIC_AUTH_PASSWORD;
if (!authUser || !authPassword) {
	console.error('BASIC_AUTH_USER и BASIC_AUTH_PASSWORD обязательны');
	process.exit(1);
}

const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
const diaFile = path.join(dataDir, 'dia.json');
const repFile = path.join(dataDir, 'rep.json');
const uploadFile = path.join(dataDir, 'upload.xlsx');

fs.mkdirSync(dataDir, { recursive: true });
for (const file of [diaFile, repFile]) {
	if (!fs.existsSync(file)) fs.copyFileSync(path.join(__dirname, 'defaults', path.basename(file)), file);
}

// phantomjs (html-pdf) рисовал 1px = 1pt, Chromium — 96px на дюйм: scale сохраняет прежнюю геометрию шаблона
var options = {
	format: 'Letter',
	printBackground: true,
	scale: 96 / 72,
	margin: { top: 0, right: 0, bottom: 0, left: 0 },
};

// Данные пользователя попадают в HTML: экранируем, а сеть Chromium глушим прокси в никуда —
// prefetch/preconnect проходят мимо request interception
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
// В названиях элементов формулы вида SO<sub>4</sub><sup>2-</sup>: возвращаем только эти теги без атрибутов
const escFormula = (v) => esc(v).replace(/&lt;(\/?)(sub|sup)&gt;/g, '<$1$2>');

const renderPdf = async (html) => {
	const browser = await puppeteer.launch({
		executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
		args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
			'--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>',
			'--host-resolver-rules=MAP * ~NOTFOUND'],
		timeout: 20000,
	});
	try {
		const page = await browser.newPage();
		await page.setJavaScriptEnabled(false);
		await page.setRequestInterception(true);
		page.on('request', (r) => (r.url().startsWith('data:image/png;base64,') ? r.continue() : r.abort()));
		await page.setContent(html, { waitUntil: 'load', timeout: 15000 });
		return Buffer.from(await page.pdf({ ...options, timeout: 20000 }));
	} finally {
		await browser.close();
	}
};

// Каждый PDF поднимает свой Chromium (~250 МБ): рендерим по одному, очередь не длиннее 3
let pdfChain = Promise.resolve(), pdfWaiting = 0;
const serialPdf = (fn) => {
	if (pdfWaiting >= 3) return Promise.reject(Object.assign(new Error('busy'), { busy: true }));
	pdfWaiting++;
	const job = pdfChain.then(fn).finally(() => pdfWaiting--);
	pdfChain = job.catch(() => {});
	return job;
};

const writeAtomic = (file, data, options) => {
	fs.writeFileSync(file + '.tmp', data, options);
	fs.renameSync(file + '.tmp', file);
};

var rep = null;
try {
	rep = JSON.parse(fs.readFileSync(repFile, 'utf8'));
} catch (e) {
	console.log('rep.json не прочитан', e.message);
}

app.get('/healthz', (req, res) => res.send('ok'));
app.use(express.static('public'));
app.use(basicAuth({users: { [authUser]: authPassword }, challenge: true}))

var img = {
	scaleLeft: null,
	scaleRight: null,
	scaleCenter: null,
	greenCircle: null,
	yellowCircle: null,
	yellowButon: null,
	greenButton: null,
}

var makeDia = (dia, workbook, tplDia) =>
{
	tplDia = fs.readFileSync('./dia.html', 'utf8');
	if(!img.scaleLeft)		img.scaleLeft = fs.readFileSync('./img/scale_left.png', {encoding: 'base64'});
	if(!img.scaleRight)		img.scaleRight = fs.readFileSync('./img/scale_right.png', {encoding: 'base64'});
	if(!img.scaleCenter)	img.scaleCenter = fs.readFileSync('./img/scale_center.png', {encoding: 'base64'});
	if(!img.greenCircle)	img.greenCircle = fs.readFileSync('./img/green_circle.png', {encoding: 'base64'});
	if(!img.emptyCircle)	img.emptyCircle = fs.readFileSync('./img/empty_circle.png', {encoding: 'base64'});
	if(!img.yellowCircle)	img.yellowCircle = fs.readFileSync('./img/yellow_circle.png', {encoding: 'base64'});
	if(!img.yellowButon)	img.yellowButon = fs.readFileSync('./img/yellow_buton.png', {encoding: 'base64'});
	if(!img.greenButton)	img.greenButton = fs.readFileSync('./img/green_button.png', {encoding: 'base64'});

	let val = 0;
	
	
	try {
		let ws = workbook.getWorksheet(dia.page)
		val = ws.getCell(dia.col + "-" + dia.row).value;
		if(typeof val === "object" && val.result) val = val.result;
	}
	catch(e)
	{
	}

	let valOrigin = val + "";
	//val = (val + "").replace(/,/g, ".").replace(/[^0-9\.]/g, "");
	val = (val + "").replace(/[^0-9\.]/g, "");
	val = (val * 1) * (dia.factor * 1);
	val = Math.round(val *1000) / 1000;
	
	let result = "";
	if(dia.min <= val && dia.max >= val) result = "Ok";
	if(dia.min > val) result = "Пониженное содержание";
	if(dia.max < val) result = "Превышение";
	
	if(valOrigin.indexOf("<") >= 0)	result = "Менее предела определения методики";
	
	//val = 100000

	let res = tplDia
		.replace("{{scaleLeft}}", 	img.scaleLeft)
		.replace("{{scaleRight}}", 	img.scaleRight)
		.replace("{{scaleCenter}}", img.scaleCenter)
		.replace("{{circle}}", 			(valOrigin.indexOf("<") >= 0 ? img.emptyCircle : (result === "Ok" ? img.greenCircle : img.yellowCircle)) )
		.replace("{{button}}", 			valOrigin.indexOf("<") >= 0 ? img.greenButton : (result === "Ok" ? img.greenButton : img.yellowButon))
		.replace("{{name}}", () => escFormula(dia.name))
		.replace("{{min}}", () => esc(dia.min))
		.replace("{{min}}", () => esc(dia.min))
		.replace("{{max}}", () => esc(dia.max))
		.replace("{{max}}", () => esc(dia.max))
		.replace("{{normal}}", () => esc(dia.ocean))
		.replace("{{result}}", () => esc(result))
		.replace("{{unit}}", () => esc(dia.unit))
		.replace("{{marginBottom}}", () => num(dia.margin))
	
	let pos = 183;

	let leftScalePos;
	let rightScalePos;
	let centerScaleWIdth;
	let centerScalePos;
	let centerPos;
	// 0 - 283
	
	if(dia.min <= val && dia.max >= val) 
	{
		leftScalePos = 283;
		rightScalePos = 0;
		centerScaleWIdth = 283;
		centerPos = 283 - 283 * (val - dia.min) / (dia.max * 1 - dia.min * 1)
		centerScalePos = 0;
	}
	else if(dia.min * 1 > val) 
	{
		rightScalePos = 0;
		centerScalePos = 0;
		centerPos = 283;

		centerScalePos = 0

		let minTemp = val * 1;
		let valTemp = dia.min * 1;
		leftScalePos = 283 - 283 * (valTemp - minTemp) / (dia.max * 1 - minTemp * 1);
		centerScaleWIdth = leftScalePos;


	}
	else if(dia.max * 1 < val) 
	{
		leftScalePos = 283;
		centerPos = 0;

		let maxTemp = val * 1;
		let valTemp = dia.max * 1;

		rightScalePos = 283 - 283 * (valTemp - dia.min) / (maxTemp * 1 - dia.min * 1)
		centerScaleWIdth = (283 - rightScalePos);
		centerScalePos = 283 - (283 - rightScalePos);
	}
	else {
		leftScalePos = 283;
		rightScalePos = 0;
		centerScaleWIdth = 283;
		centerPos = 283 - 0;
	}
	
	res = res	
		.replace("{{leftScalePos}}", 	leftScalePos + "")
		.replace("{{leftScalePos}}", 	leftScalePos + "")
		.replace("{{rightScalePos}}", 	rightScalePos + "")
		.replace("{{rightScalePos}}", 	rightScalePos + "")
		.replace("{{scaleCenterWidth}}", 	centerScaleWIdth)
		.replace("{{scaleCenterPos}}", 	centerScalePos)
		.replace("{{circlePos}}", 	centerPos)
		.replace("{{circlePos}}", 	centerPos)
		.replace("{{circlePos}}", 	centerPos)

	if(valOrigin.indexOf("<") >= 0) val = "";
	
	res = res	
		.replace("{{val}}", val + "")
		.replace("{{val}}", val + "")
		.replace("{{val}}", val + "")
		.replace("{{val}}", val + "")
		.replace("{{valOrigin}}", () =>
			esc(valOrigin.indexOf("<") >= 0 ? valOrigin : (val + ""))
			)

	return res;
}

app.get('/api/pdf', async function(req, res) {
  console.log('GET PDF');

	try {
		const pdf = await serialPdf(async () => {
		var tpl = fs.readFileSync('./tpl.html', 'utf8');
		var diaJson = fs.readFileSync(diaFile, 'utf8');
		let arrDia = JSON.parse(diaJson);
		
		if(rep)
		{
			tpl = tpl
				.replace("{{repNumber}}", () => esc(rep.number))
				.replace("{{dateOtb}}", () => esc(rep.dateOtb))
				.replace("{{date}}", () => esc(rep.date))
				.replace("{{dataAnalize}}", () => esc(rep.dataAnalize))
				.replace("{{zakaz4ik}}", () => esc(rep.zakaz4ik))
				//.replace("{{mark}}", rep.mark)
				.replace("{{obem}}", () => esc(rep.obem))
				.replace("{{pribor}}", () => esc(rep.pribor))
		}


		const workbook = new ExcelJS.Workbook();
		await workbook.xlsx.readFile(uploadFile);

		try {
			let ws = workbook.getWorksheet(rep.markPage)
			let val = ws.getCell(rep.markCol + "-" + rep.markRow).value;
			tpl = tpl.replace("{{mark}}", () => esc(val && typeof val === "object" ? val.result : val))
			//console.log("MARK ", typeof val, val)
		}
		catch(e)
		{
			console.log("MARK err", e)
		}


		let arrDiaHtml = [];
		for(let i = 0; i < arrDia.length; i++) arrDiaHtml.push(makeDia(arrDia[i], workbook, tpl))
		tpl = tpl.replace("{{dia}}", () => arrDiaHtml.join(""))

		return renderPdf(tpl);
		});
		res.type('application/pdf').send(pdf);
	} catch(e)
	{
		console.log("PDF err", e.busy ? 'busy' : e)
		res.status(e.busy ? 503 : 500).end();
	}
});

app.get('/api/dia', function(req, res)
{
	var dia = fs.readFileSync(diaFile, 'utf8');
	res.send(dia);	
	res.end();	
});

app.get('/api/rep', function(req, res)
{
	var dia = fs.readFileSync(repFile, 'utf8');
	res.send(dia);	
	res.end();	
});

app.post('/api/upload', function(req, res)
{
	console.log("UPLOAD")

  let body = Buffer.alloc(0)

  req.on('data', function (data) { 
    body = Buffer.concat([body, data])
  })
  req.on('end', function (_data)
  {
  	try {
	  	let obj = JSON.parse(body);
  	
	  	writeAtomic(diaFile, JSON.stringify(obj.arrDiagram, null, 2), {encoding: 'utf8'});
	  	if(obj.rep) writeAtomic(repFile, JSON.stringify(obj.rep, null, 2), {encoding: 'utf8'});
	  	if(obj.file) {
	  		// indexOf вместо /.*base64,/: регэксп квадратичный на строке без "base64,"
	  		const i = obj.file.indexOf('base64,');
	  		writeAtomic(uploadFile, i >= 0 ? obj.file.slice(i + 7) : obj.file, {encoding: 'base64'});
	  	}
	  	if(obj.rep) rep = obj.rep;

	  	res.end(JSON.stringify({ status: 'ok' }))
  	} catch (e) {
  		console.log("UPLOAD err", e)
  		res.status(e instanceof SyntaxError ? 400 : 500).end(JSON.stringify({ status: 'error' }))
  	}
  })
});

app.post('/api/saveDia', function(req, res)
{
  let body = Buffer.alloc(0)
  req.on('data', function (data) { 
    body = Buffer.concat([body, data])
  })
  req.on('end', function (_data)
  {
  	try {
	  	let obj = JSON.parse(body);
  	
	  	writeAtomic(diaFile, JSON.stringify(obj.arrDiagram, null, 2), {encoding: 'utf8'});
	  	if(obj.rep) writeAtomic(repFile, JSON.stringify(obj.rep, null, 2), {encoding: 'utf8'});
	  	if(obj.rep) rep = obj.rep;
	  	res.end(JSON.stringify({ status: 'ok' }))
  	} catch (e) {
  		console.log("SAVE err", e)
  		res.status(e instanceof SyntaxError ? 400 : 500).end(JSON.stringify({ status: 'error' }))
  	}
	});
});

console.log('Working');
app.listen(port)
