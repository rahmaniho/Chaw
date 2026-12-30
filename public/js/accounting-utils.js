// Shared, dependency-free calculations used by the online UI and offline API.
export function isLowStock(product) {
  const minimum = Number(product?.min_stock || 0);
  const stock = Number(product?.stock || 0);
  return Number.isFinite(minimum) && Number.isFinite(stock) && minimum > 0 && stock <= minimum;
}

export function calculateProfitMetrics(sales = [], returns = [], expenses = 0) {
  const sum = (invoices, field) => invoices.reduce((total, invoice) => total + Number(invoice[field] || 0), 0);
  const salesRevenue = sum(sales, 'total');
  const returnsValue = sum(returns, 'total');
  const salesCost = sum(sales, 'cost_total');
  const returnCost = sum(returns, 'cost_total');
  const netSales = salesRevenue - returnsValue;
  const costOfGoodsSold = salesCost - returnCost;
  const grossProfitBeforeReturns = salesRevenue - salesCost;
  const grossProfit = netSales - costOfGoodsSold;
  return {
    sales_revenue: salesRevenue,
    gross_sales: salesRevenue,
    returns_value: returnsValue,
    returns: returnsValue,
    net_sales: netSales,
    sales_cost: salesCost,
    returns_cost: returnCost,
    cost_of_goods_sold: costOfGoodsSold,
    gross_profit_before_returns: grossProfitBeforeReturns,
    gross_profit: grossProfit,
    net_profit: grossProfit - Number(expenses || 0)
  };
}
