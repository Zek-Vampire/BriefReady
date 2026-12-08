import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  for(const width of [1366,390]){
    const ctx=await browser.newContext({viewport:{width,height:900},reducedMotion:width<500?'reduce':'no-preference',permissions:['clipboard-read','clipboard-write']});
    const page=await ctx.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(process.env.BRIEFREADY_URL||'http://127.0.0.1:8000');
    await page.getByRole('button',{name:'Storefront',exact:true}).click();
    if(process.env.BRIEFREADY_LIVE_AI && width===1366){
      await page.getByRole('button',{name:'Start AI conversation'}).click();
      const cards=page.locator('.proposal');
      await cards.first().waitFor({timeout:60000});
      const proposal=await cards.first().locator('strong').innerText();
      await page.getByLabel('Message BriefReady').fill('Can you suggest a simpler version for a one-week launch?');
      await page.getByRole('button',{name:'Send message'}).click();
      await page.locator('.bubble.advisor').nth(1).waitFor({timeout:60000});
      await cards.first().getByRole('button',{name:'Approve recommendation'}).click();
      await cards.first().getByRole('button',{name:'Approved',exact:true}).waitFor();
      await page.getByRole('button',{name:"Compiled brief"}).click();
      assert.ok((await page.getByLabel('Editable handoff').inputValue()).includes(proposal));
      console.log('Verified live opening proposals, follow-up, approval and compilation.');
      await page.getByRole('button',{name:'New project',exact:true}).first().click();
      await page.getByRole('button',{name:'Storefront',exact:true}).click();
    }
    await page.getByLabel('Use Groq for this project').uncheck();
    if(process.env.BRIEFREADY_SCREENSHOT)await page.screenshot({path:process.env.BRIEFREADY_SCREENSHOT+'-'+width+'.png',fullPage:true});
    await page.getByRole('button',{name:'Analyse request'}).click();
    await page.getByRole('button',{name:'Review decisions'}).click();
    await page.getByRole('button',{name:'Yes, include customer accounts'}).click();
    await page.getByRole('button',{name:'Approve decision'}).click();
    await page.locator('#decision option[value="recovery"]').waitFor({state:'attached'});
    await page.getByLabel('Decision to review').selectOption('accounts');
    await page.getByRole('button',{name:'No, exclude customer accounts'}).click();
    await page.getByRole('button',{name:'Approve decision'}).click();
    await page.locator('#decision option[value="recovery"]').waitFor({state:'detached'});
    await page.getByRole('button',{name:'Keep open and compile'}).click();
    const brief=page.getByLabel('Editable handoff');
    assert.match(await brief.inputValue(),/Explicit exclusions\n\nNo, exclude customer accounts/);
    await brief.fill((await brief.inputValue())+'\nReady for review.');
    await page.getByRole('button',{name:'Copy brief'}).click();
    await page.getByRole('button',{name:'Copied',exact:true}).waitFor();
    assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/Ready for review\.$/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(errors,[]);
    await ctx.close();
    console.log('Verified intake, dependencies, edited export and clipboard at '+width+'px');
  }
}finally{await browser.close()}
