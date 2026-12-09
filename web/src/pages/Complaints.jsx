import { useState, useEffect } from 'react';
import { go, request } from '../api.js';

export default function Complaints() {
  const [orderId, setOrderId] = useState('');
  const [type, setType] = useState('customer');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  // Pre-fill the type from the user's role, but only once on mount.
  useEffect(() => {
    request('/me')
      .then((result) => {
        const role = result.user?.role;
        if (role === 'customer' || role === 'artisan') setType(role);
      })
      .catch(() => {
        // Not logged in – leave the default.
      });
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await request('/auth/complaints', {
        method: 'POST',
        body: JSON.stringify({ orderId: Number(orderId), type, description }),
      });

      setSuccess(true);
      setLoading(false);
      setTimeout(() => {
        setOrderId('');
        setDescription('');
        setSuccess(false);
        go('home');
      }, 3000);
    } catch (err) {
      setError(err.message || 'Failed to submit complaint.');
      setLoading(false);
    }
  };

  return (
    <main className="container content complaints-page">
      <h2>Submit a Complaint</h2>

      {error && <p className="error">{error}</p>}

      {success && (
        <p className="success">
          Your complaint has been submitted. An administrator will review it and contact you at the email on your account.
        </p>
      )}

      <form className="form panel" onSubmit={handleSubmit}>
        <label>
          Order ID
          <input
            type="number"
            value={orderId}
            min="1"
            onChange={(e) => setOrderId(e.target.value)}
            placeholder="Enter order ID"
            required
          />
        </label>

        <label>
          Complaint type
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="customer">Customer complaint</option>
            <option value="artisan">Artisan complaint</option>
          </select>
        </label>

        <label>
          Description
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={4}
            minLength={10}
            maxLength={4000}
            placeholder="Describe the issue in detail…"
            required
          />
        </label>

        <button type="submit" disabled={loading} className="primary full">
          {loading ? 'Submitting…' : 'Submit complaint'}
        </button>
      </form>
    </main>
  );
}