import fastify from 'fastify'

const app = fastify();
const PORT = Number(process.env.PORT) || 4000;


app.listen({ port: PORT }, (err, address) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  console.log(`Server listening at ${address}`);
})