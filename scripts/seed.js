import '../server/config/env.js';
import { pool } from '../src/db.js';

export async function seed() {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Create sample users (customer and artisan)
    await client.query(`
      INSERT INTO users (name, email, password_hash, password_salt, role, email_verified, phone_verified, accepted_terms, accepted_terms_at, accepted_terms_version)
      VALUES
        ('John Doe', 'john@example.com', 'hash1', 'salt1', 'customer', TRUE, TRUE, TRUE, NOW(), '1.0'),
        ('Jane Smith', 'jane@example.com', 'hash2', 'salt2', 'customer', TRUE, TRUE, TRUE, NOW(), '1.0'),
        ('Artisan Bob', 'bob@artisan.com', 'hash3', 'salt3', 'artisan', TRUE, TRUE, TRUE, NOW(), '1.0'),
        ('Alice Johnson', 'alice@artisan.com', 'hash4', 'salt4', 'artisan', TRUE, TRUE, TRUE, NOW(), '1.0')
      ON CONFLICT (email) DO NOTHING;
    `);

    // Get the created users
    const usersResult = await client.query('SELECT id, role, email FROM users WHERE email IN ($1, $2, $3, $4)', ['john@example.com', 'jane@example.com', 'bob@artisan.com', 'alice@artisan.com']);
    const users = usersResult.rows;
    const userMap = {};
    users.forEach(u => userMap[u.email] = u);

    // Create artisan profiles
    await client.query(`
      INSERT INTO artisans (user_id, skill, area, bio, starting_price, rating, verification_status, created_at)
      VALUES
        ($1, 'Web Development', 'New York', 'Full stack developer with 5 years experience', 50, 4.8, 'verified', NOW()),
        ($2, 'Graphic Design', 'Los Angeles', 'Creative designer specializing in branding', 75, 5.0, 'verified', NOW())
      ON CONFLICT DO NOTHING;
    `, [users[0].id, users[2].id]);

    // Create products
    await client.query(`
      INSERT INTO products (artisan_id, name, description, price, image_url, in_stock, created_at)
      VALUES
        ($1, 'Website Theme', 'Premium responsive website theme', 49, 'https://example.com/theme1.jpg', TRUE, NOW()),
        ($2, 'Logo Design Package', 'Complete logo design package', 99, 'https://example.com/logo1.jpg', TRUE, NOW())
      ON CONFLICT DO NOTHING;
    `, [users[0].id, users[2].id]);

    // Create a conversation between customer and artisan
    const convResult = await client.query(`
      INSERT INTO conversations (customer_id, artisan_id, updated_at, created_at)
      VALUES ($1, $2, NOW(), NOW())
      RETURNING id
    `, [users[0].id, users[2].id]);

    // Create sample messages
    await client.query(`
      INSERT INTO messages (conversation_id, sender_id, body, type, created_at)
      VALUES ($1, $2, 'Hello, I interested in your services!', 'text', NOW())
    `, [convResult.rows[0].id, users[0].id]);

    await client.query(`
      INSERT INTO messages (conversation_id, sender_id, body, type, created_at)
      VALUES ($1, $2, 'Hi there! How can I help you?', 'text', NOW())
    `, [convResult.rows[0].id, users[2].id]);

    // Create a sample order
    await client.query(`
      INSERT INTO orders (conversation_id, customer_id, artisan_id, description, amount, platform_fee, artisan_amount, status, created_at)
      VALUES ($1, $2, $3, 'Website development project', 500, 50, 450, 'requested', NOW())
    `, [convResult.rows[0].id, users[0].id, users[2].id]);

    await client.query('COMMIT');
    console.log('Database seeded successfully!');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Seeding failed:', error.message);
    throw error;
  } finally {
    client.release();
  }
}

seed();