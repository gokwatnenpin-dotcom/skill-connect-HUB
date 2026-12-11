import { useEffect, useState } from 'react';
import { go, request } from '../api.js';
import { productNaira } from '../format.js';
import { AREAS_BY_STATE, NIGERIAN_STATES } from '../../../data/nigeriaLocations.js';

export default function Home() {
  const [filters, setFilters] = useState({ service: '', state: '', area: '' });
  const [sort, setSort] = useState('');
  const [artisans, setArtisans] = useState([]);
  const [products, setProducts] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function search(event) {
    event?.preventDefault();
    const query = new URLSearchParams({ ...filters, ...(sort ? { sort } : {}) });
    setLoading(true);
    try {
    const [artisanResults, productResults] = await Promise.all([
      request(`/artisans?${query}`),
      request(`/products?search=${encodeURIComponent(filters.service)}&state=${encodeURIComponent(filters.state)}&area=${encodeURIComponent(filters.area)}`),
    ]);
    setArtisans(Array.isArray(artisanResults) ? artisanResults : []);
    setProducts(Array.isArray(productResults) ? productResults : []);
    setError('');
    } catch (requestError) { setError(requestError.message); }
    finally { setLoading(false); }
  }

  useEffect(() => { const timer = setTimeout(() => search(), 180); return () => clearTimeout(timer); }, [filters.service, filters.state, filters.area, sort]);

  return (
    <main>
      <section className="hero"><div className="container"><p className="eyebrow">Local skills. Direct conversations.</p><h1>Find an artisan. Send a message.</h1><p className="lead">Talk directly, share details and photos, and pay safely inside SkillConnectLABS.</p></div></section>
      <section className="container search-section">
        <form className="search-box" onSubmit={search}>
          <label>Skill or product<input value={filters.service} maxLength="80" onChange={(event) => setFilters({ ...filters, service: event.target.value })} placeholder="Tailor, phone repair..." /></label>
          <label>State<select value={filters.state} onChange={(event) => setFilters({ ...filters, state: event.target.value, area: '' })}><option value="">All states</option>{NIGERIAN_STATES.map((state) => <option key={state} value={state}>{state === 'Federal Capital Territory' ? 'FCT (Abuja)' : state}</option>)}</select></label>
          <label>Area / LGA<select value={filters.area} disabled={!filters.state} onChange={(event) => setFilters({ ...filters, area: event.target.value })}><option value="">{filters.state ? 'All areas in selected state' : 'Choose a state first'}</option>{(AREAS_BY_STATE[filters.state] || []).map((area) => <option key={area} value={area}>{area}</option>)}</select></label>
          <label>Sort<select value={sort} onChange={(event) => setSort(event.target.value)}><option value="">Newest</option><option value="top">Top rated</option></select></label>
          <button className="primary sm:col-span-2 lg:col-span-1">Search</button>
        </form>
      </section>
      <section className="container content">
        {error && <div className="error-page" role="alert"><p>{error}</p><button className="secondary" onClick={() => search()}>Retry</button></div>}
        {loading && <p className="muted" role="status">Updating results…</p>}
        <div className="section-heading"><div><p className="eyebrow">Artisans</p><h2>Find people near you</h2></div><span>{artisans.length} found</span></div>
        <div className="cards">{artisans.map((artisan) => <article className="card" key={artisan.id}><img src={artisan.imageUrl || '/placeholder.svg'} alt="" /><div className="card-body"><h3>{artisan.name}</h3><p className="muted">{artisan.skill} · {[artisan.area, artisan.state].filter(Boolean).join(', ')}</p><p className="trust-line">{artisan.reviewCount ? `★ ${artisan.averageRating} (${artisan.reviewCount})` : 'New'} {artisan.verified && <span className="badge">Verified</span>} {artisan.topRated && <span className="badge">Top rated</span>} {artisan.reliable && <span className="badge">Reliable</span>}</p><p>{artisan.bio || 'Open to messages about services and products.'}</p><button className="primary full" onClick={() => go(`artisan/${artisan.id}`)}>View profile</button></div></article>)}</div>
        <div className="section-heading products-heading"><div><p className="eyebrow">Shop</p><h2>Products from artisans</h2></div><span>{products.length} found</span></div>
        <div className="product-grid">{products.map((product) => <article className="product card" key={product.id}><img src={product.imageUrl} alt="" /><div className="card-body"><h3>{product.name}</h3><p className="muted">{product.artisanName} · {[product.area, product.state].filter(Boolean).join(', ')}</p><strong>{productNaira(product.price)}</strong><button className="primary full" onClick={() => go(`product/${product.id}`)}>View product</button></div></article>)}</div>
        {!artisans.length && !products.length && <div className="empty">No artisans or products yet. Create an artisan account to add yours.</div>}
      </section>
    </main>
  );
}
