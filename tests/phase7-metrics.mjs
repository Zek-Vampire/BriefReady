// Test-only D1 instrumentation counts submitted statements, including batch
// members, without changing the results or exposing SQL and parameter values.
export function measuredDatabase(db, metrics) {
  const originals=new WeakMap();
  function wrap(statement){
    const wrapped={bind:(...args)=>wrap(statement.bind(...args))};
    for(const method of ['all','first','raw','run']){
      wrapped[method]=(...args)=>{
        metrics.statements++;
        metrics.calls++;
        return statement[method](...args);
      };
    }
    originals.set(wrapped,statement);
    return wrapped;
  }
  return {
    prepare:sql=>wrap(db.prepare(sql)),
    batch:items=>{
      metrics.statements+=items.length;
      metrics.calls++;
      return db.batch(items.map(item=>originals.get(item)));
    }
  };
}
